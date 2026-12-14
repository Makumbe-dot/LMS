"""Loan lifecycle: quote, apply, approve, reject, disburse, balances, arrears,
write-off and reschedule.

Services mutate model instances in memory and persist them through
refresh_balances(), which is the single place that writes the schedule and the
loan's running balances back to SQL Server. Callers wrap their work in
transaction.atomic().
"""
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

from django.db import IntegrityError, transaction
from django.db.models import Prefetch

from ..exceptions import BusinessRuleError
from ..models import (
    Borrower,
    Instalment,
    InstalmentStatus,
    Loan,
    LoanProduct,
    LoanStatus,
    OrganisationSetting,
    Sequence,
    Transaction,
    TxnType,
    User,
)
from . import charges, fx, periods, workdays
from .amortisation import (
    MONTHLY,
    add_months,
    annual_percentage_rate,
    build_schedule,
    monthly_equivalent,
    nth_due_date,
    q,
    set_day,
    total_interest,
)
from .scoring import score_application, store_on_loan

ZERO = Decimal("0")

# Instalment columns that the services mutate in memory.
INSTALMENT_WRITE_FIELDS = [
    "principal_due", "interest_due", "penalty_due", "charge_due",
    "principal_paid", "interest_paid", "penalty_paid", "charge_paid",
    "status", "paid_date", "last_penalty_date", "interest_rebated",
]

# Loan columns that refresh_balances owns.
LOAN_BALANCE_FIELDS = [
    "principal_outstanding", "interest_outstanding", "penalties_outstanding",
    "charges_outstanding", "total_paid", "status", "closed_at",
]


def sched(loan: Loan) -> list[Instalment]:
    """The loan's instalments as one stable in-memory list.

    Repeated calls hand back the same objects, so a service can mutate an
    instalment and a later call sees the change - the behaviour the lifecycle
    logic relies on. Uses a prefetch when the caller set one up.
    """
    cached = getattr(loan, "_sched_cache", None)
    if cached is not None:
        return cached
    prefetched = getattr(loan, "_prefetched_objects_cache", {})
    if "instalments" in prefetched:
        loan._sched_cache = list(loan.instalments.all())
    else:
        loan._sched_cache = list(loan.instalments.order_by("number"))
    return loan._sched_cache


def set_sched(loan: Loan, rows: list[Instalment]) -> None:
    loan._sched_cache = rows


def _create_schedule(loan: Loan, rows) -> list[Instalment]:
    """Insert an amortisation schedule and re-read it so every row carries its id.

    SQL Server does not hand back identity values from a multi-row INSERT, so the
    objects bulk_create() returns have no primary key and could not later be
    bulk_updated. Reading the schedule back is one cheap query and keeps the
    in-memory list authoritative.
    """
    Instalment.objects.bulk_create([
        Instalment(
            loan=loan, number=r.number, due_date=r.due_date, opening_balance=r.opening_balance,
            principal_due=r.principal_due, interest_due=r.interest_due,
            closing_balance=r.closing_balance,
        ) for r in rows
    ])
    fresh = list(Instalment.objects.filter(loan_id=loan.pk).order_by("number"))
    set_sched(loan, fresh)
    return fresh


def next_number(prefix: str, width: int = 6) -> str:
    """Next human-readable number for a prefix, e.g. LN-000045.

    The counter row is locked for the duration of the surrounding transaction
    (SQL Server takes an UPDLOCK), so two officers capturing applications at the
    same moment cannot be handed the same number.
    """
    with transaction.atomic():
        seq = Sequence.objects.select_for_update().filter(pk=prefix).first()
        if seq is None:
            try:
                with transaction.atomic():
                    Sequence.objects.create(prefix=prefix, value=0)
            except IntegrityError:
                pass  # another transaction created it first
            seq = Sequence.objects.select_for_update().get(pk=prefix)
        seq.value += 1
        seq.save(update_fields=["value"])
        return f"{prefix}-{seq.value:0{width}d}"


def _fees(product: LoanProduct, principal: Decimal) -> tuple[Decimal, Decimal]:
    admin = q(principal * product.admin_fee_pct / 100)
    ins = q(principal * product.insurance_fee_pct / 100)
    return admin, ins


def _apr(net_advanced: Decimal, rows, start: date) -> Decimal | None:
    """The APR of a schedule, fees included. See amortisation.annual_percentage_rate."""
    return annual_percentage_rate(net_advanced, [(r.due_date, r.instalment) for r in rows], start)


TERM_UNITS = {"monthly": "months", "fortnightly": "fortnights", "weekly": "weeks"}
_WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]


def _weekday(name: str | None) -> int | None:
    """Monday = 0, from a group's free-text meeting day ("Friday", "fri"). None if unreadable."""
    key = (name or "").strip().lower()[:3]
    return _WEEKDAYS.index(key) if key in _WEEKDAYS else None


def meeting_day_of(borrower: Borrower | None) -> str | None:
    """The meeting day of the group the borrower currently stands behind, if any."""
    if borrower is None:
        return None
    from ..models import GroupMember

    membership = (GroupMember.objects.filter(borrower=borrower, is_active=True)
                  .select_related("group").first())
    return membership.group.meeting_day if membership else None


def default_first_due(disb: date, payday: int | None, frequency: str = MONTHLY,
                      meeting_day: str | None = None) -> date:
    """When the first instalment falls if nobody says otherwise.

    Monthly: the borrower's next payday at least ~2 weeks after disbursement, since
    a monthly loan is repaid out of a salary. Weekly or fortnightly: one period
    after disbursement, moved forward to the group's meeting day when the borrower
    is in a group, since that is where a group loan is repaid.
    """
    if frequency == MONTHLY:
        if payday:
            candidate = set_day(disb, payday)
            if (candidate - disb).days < 14:
                candidate = set_day(add_months(disb, 1), payday)
            return candidate
        return add_months(disb, 1)

    candidate = nth_due_date(disb, 1, frequency)
    weekday = _weekday(meeting_day)
    if weekday is not None:
        candidate += timedelta(days=(weekday - candidate.weekday()) % 7)
    return candidate


def validate_terms(product: LoanProduct, principal: Decimal, term: int) -> None:
    if not product.is_active:
        raise BusinessRuleError("Product is not active")
    if not (product.min_amount <= principal <= product.max_amount):
        raise BusinessRuleError(
            f"Principal must be between {product.min_amount} and {product.max_amount}")
    if not (product.min_term_months <= term <= product.max_term_months):
        unit = TERM_UNITS.get(product.repayment_frequency, "instalments")
        raise BusinessRuleError(
            f"Term must be between {product.min_term_months} and {product.max_term_months} {unit}")


def quote(product: LoanProduct, principal: Decimal, term: int,
          disbursement_date: date | None = None, borrower: Borrower | None = None) -> dict:
    """Indicative pricing and schedule, plus the affordability check."""
    validate_terms(product, principal, term)
    disb = disbursement_date or date.today()
    frequency = product.repayment_frequency
    first_due = default_first_due(disb, borrower.payday if borrower else None, frequency,
                                  meeting_day_of(borrower) if frequency != MONTHLY else None)
    rows = build_schedule(principal, product.interest_rate_pct, term, first_due,
                          product.rate_method, frequency, workdays.load())
    admin, ins = _fees(product, principal)
    catalogue = charges.quote_for(product, principal)
    other = q(sum((row["amount"] for row in catalogue), ZERO))
    ti = total_interest(rows)
    fees = q(admin + ins + other)
    # Salaries are monthly, so a weekly instalment is measured as what it comes to
    # over a month. Comparing the raw weekly figure would pass a loan that takes
    # four times the limit. Salaries are also in the organisation's currency, so a
    # foreign-currency instalment is measured at today's rate.
    currency = fx.normalise(product.currency) or fx.base_currency()
    rate = fx.rate_on(currency, disb)
    per_month = monthly_equivalent(rows[0].instalment, frequency)
    per_month_base = fx.to_base(per_month, rate)
    aff_pct = affordable = None
    cap = income_cap(product, borrower)
    if borrower and borrower.net_salary and borrower.net_salary > 0:
        # Both sides in the organisation's currency, at the day's rates: a ZiG
        # salary against a USD instalment, or the other way round.
        aff_pct = q(per_month_base / borrower.income_in_base(disb) * 100)
        affordable = aff_pct <= cap
    return {
        "currency": currency,
        "fx_rate": rate,
        "principal": q(principal),
        "term_months": term,
        "repayment_frequency": frequency,
        "interest_rate_pct": product.interest_rate_pct,
        "rate_method": product.rate_method,
        "instalment_amount": rows[0].instalment,
        "monthly_equivalent": per_month,
        "total_interest": ti,
        "total_repayable": q(principal + ti),
        "admin_fee": admin,
        "insurance_fee": ins,
        "other_charges": other,
        "charges": catalogue,
        "net_disbursed": q(principal - fees),
        # What the loan costs over and above the money advanced, and the yearly rate
        # that cost works out to. The monthly nominal rate alone understates both,
        # because it leaves out the fees taken off the top.
        "total_cost_of_credit": q(ti + fees),
        "apr_pct": _apr(q(principal) - fees, rows, disb),
        "affordability_pct": aff_pct,
        "affordable": affordable,
        "affordability_limit_pct": cap,
        "income_basis": ("net salary" if borrower is None or borrower.is_employed
                         else "net business income"),
        "schedule": [vars(r) for r in rows],
        "scorecard": (score_application(borrower, product, principal, term, per_month_base)
                      if borrower else None),
    }


def offered_schedule(loan: Loan, on: date | None = None) -> tuple[list[dict], Decimal | None]:
    """The schedule and APR a loan not yet paid out is being offered on.

    From the loan's own terms, as disbursement will build it, not the product's
    terms today: a product repriced or withdrawn after the application must not
    change, or refuse, the agreement the borrower is shown and signs.
    """
    disb = on or date.today()
    first_due = default_first_due(disb, loan.borrower.payday, loan.repayment_frequency,
                                  loan.group.meeting_day if loan.group_id else None)
    rows = build_schedule(loan.principal, loan.interest_rate_pct, loan.term_months, first_due,
                          loan.rate_method, loan.repayment_frequency, workdays.load())
    fees = q(loan.admin_fee + loan.insurance_fee + loan.other_charges)
    return [vars(r) for r in rows], _apr(q(loan.principal - fees), rows, disb)


def income_cap(product: LoanProduct, borrower: Borrower | None) -> Decimal:
    """The most of a month's net income this product lets repayments take: the
    salary limit for the employed, the business limit for everyone else."""
    if borrower is not None and not borrower.is_employed:
        return product.max_instalment_to_business_pct
    return product.max_instalment_to_salary_pct


def _borrowers_guarantors(borrower: Borrower, guarantor_ids) -> list:
    """The borrower's guarantors named by id; every one of them when ids is None."""
    held = list(borrower.guarantors.all())
    if guarantor_ids is None:
        return held
    wanted = {int(g) for g in guarantor_ids}
    chosen = [g for g in held if g.id in wanted]
    unknown = wanted - {g.id for g in chosen}
    if unknown:
        raise BusinessRuleError(
            f"Guarantor(s) {', '.join(str(g) for g in sorted(unknown))} are not held against "
            f"{borrower.full_name}. Add them to the borrower first.")
    return chosen


def set_guarantors(loan: Loan, guarantor_ids) -> list:
    """Change who guarantees a loan. Only before the money moves: once disbursed,
    the guarantors are the ones on the agreement the borrower signed."""
    if loan.status not in (LoanStatus.PENDING, LoanStatus.APPROVED):
        raise BusinessRuleError(
            f"Loan is {loan.status}; guarantors can only be changed before disbursement")
    chosen = _borrowers_guarantors(loan.borrower, guarantor_ids)
    loan.guarantors.set(chosen)
    return chosen


def apply(borrower: Borrower, product: LoanProduct, principal: Decimal, term: int,
          purpose: str | None, officer: User, application_date: date | None = None,
          refinanced_from: Loan | None = None, group=None, guarantor_ids=None) -> Loan:
    """Capture an application.

    `guarantor_ids` picks which of the borrower's guarantors stand behind this loan;
    None means all of them, which is what every loan had before guarantors were
    held per loan.
    """
    from .groups import check_can_borrow

    validate_terms(product, principal, term)
    guarantors = _borrowers_guarantors(borrower, guarantor_ids)
    if borrower.is_blacklisted:
        raise BusinessRuleError("Borrower is blacklisted")
    if not borrower.kyc_verified:
        raise BusinessRuleError("Borrower KYC is not verified")

    open_loans = borrower.loans.filter(
        status__in=[LoanStatus.PENDING, LoanStatus.APPROVED, LoanStatus.ACTIVE])
    if refinanced_from is not None:
        # A top-up is allowed to sit beside the loan it will settle, and nothing else.
        open_loans = open_loans.exclude(pk=refinanced_from.pk)
    open_loan = open_loans.first()
    if open_loan:
        raise BusinessRuleError(f"Borrower already has an open loan ({open_loan.loan_no})")

    # Joint liability: the group's standing is a fact about this application.
    check_can_borrow(borrower, application_date)
    if group is None:
        # A member's loan is the group's exposure whether or not anyone said so
        # (groups.member_loans counts it either way), so it is booked to the group.
        from ..models import GroupMember

        membership = GroupMember.objects.filter(borrower=borrower, is_active=True).first()
        group = membership.group if membership else None
    if not borrower.net_salary or borrower.net_salary <= 0:
        raise BusinessRuleError(
            "Record the borrower's net monthly income first: the net salary, or for a "
            "business owner the monthly sales and costs, so affordability can be checked")
    qt = quote(product, principal, term, application_date, borrower)
    if qt["affordable"] is False:
        raise BusinessRuleError(
            f"Repayments come to {qt['affordability_pct']}% of {qt['income_basis']} a month; "
            f"product limit is {qt['affordability_limit_pct']}%")
    loan = Loan.objects.create(
        loan_no=next_number("LN"), borrower=borrower, product=product, officer=officer,
        branch_id=borrower.branch_id or getattr(officer, "branch_id", None),
        principal=q(principal), interest_rate_pct=product.interest_rate_pct,
        rate_method=product.rate_method, repayment_frequency=product.repayment_frequency,
        term_months=term, currency=qt["currency"], fx_rate=qt["fx_rate"],
        purpose=purpose, admin_fee=qt["admin_fee"], insurance_fee=qt["insurance_fee"],
        other_charges=qt["other_charges"],
        instalment_amount=qt["instalment_amount"], total_interest=qt["total_interest"],
        apr_pct=qt["apr_pct"],
        status=LoanStatus.PENDING, application_date=application_date or date.today(),
        refinanced_from=refinanced_from, group=group,
    )
    set_sched(loan, [])
    if guarantors:
        loan.guarantors.set(guarantors)
    if qt.get("scorecard"):
        store_on_loan(loan, qt["scorecard"])
    return loan


def approve(loan: Loan, user: User) -> Loan:
    if loan.status != LoanStatus.PENDING:
        raise BusinessRuleError(f"Loan is {loan.status}, cannot approve")
    if user.id == loan.officer_id and not user.is_admin:
        raise BusinessRuleError("Whoever originated a loan cannot approve it")
    from .screening import assert_clear  # screening imports models only; kept local like signatures

    assert_clear(loan.borrower, "approve this loan")
    limit = user.approval_limit
    if limit is None:
        limit = OrganisationSetting.load().officer_approval_limit
    # The limit is in the organisation's currency; a foreign loan is measured at
    # today's rate.
    principal_base = fx.to_base(loan.principal, fx.rate_on(loan.currency))
    if not user.is_admin and principal_base > limit:
        raise BusinessRuleError(
            f"{loan.principal} {loan.currency or fx.base_currency()} "
            f"({principal_base} {fx.base_currency()}) is above the {limit} you "
            f"may approve; this one needs an administrator")
    loan.status = LoanStatus.APPROVED
    loan.approved_at = datetime.now(timezone.utc)
    loan.approved_by = user
    loan.save(update_fields=["status", "approved_at", "approved_by"])
    return loan


def reject(loan: Loan, user: User, reason: str | None) -> Loan:
    if loan.status not in (LoanStatus.PENDING, LoanStatus.APPROVED):
        raise BusinessRuleError(f"Loan is {loan.status}, cannot reject")
    loan.status = LoanStatus.REJECTED
    loan.rejection_reason = reason or "Rejected"
    loan.save(update_fields=["status", "rejection_reason"])
    return loan


def disburse(loan: Loan, user: User, disbursement_date: date | None,
             first_instalment_date: date | None, method: str, reference: str | None) -> Loan:
    if loan.status != LoanStatus.APPROVED:
        raise BusinessRuleError(f"Loan is {loan.status}, must be approved before disbursement")
    disb = disbursement_date or date.today()
    from .signatures import assert_signed_for_disbursement  # signatures imports this module

    assert_signed_for_disbursement(loan)
    from .screening import assert_clear

    assert_clear(loan.borrower, "pay this loan out")
    # Before the schedule is built and written. An application may sit in a closed
    # month — capturing and approving are not postings — but moving the money is.
    periods.assert_open(disb, "This disbursement")
    first_due = first_instalment_date or default_first_due(
        disb, loan.borrower.payday, loan.repayment_frequency,
        loan.group.meeting_day if loan.group_id else None)
    if first_due <= disb:
        raise BusinessRuleError("First instalment date must be after the disbursement date")
    rows = build_schedule(loan.principal, loan.interest_rate_pct, loan.term_months, first_due,
                          loan.rate_method, loan.repayment_frequency, workdays.load())
    _create_schedule(loan, rows)

    loan.status = LoanStatus.ACTIVE
    # The rate the ledger carries this loan at, until the next revaluation: the
    # spot rate on the day the money went out. Set before the Transaction below,
    # whose posting reads it.
    loan.fx_rate = fx.rate_on(loan.currency, disb)
    loan.disbursement_date = disb
    loan.first_instalment_date = first_due
    loan.maturity_date = rows[-1].due_date
    fees = q(loan.admin_fee + loan.insurance_fee + loan.other_charges)
    loan.instalment_amount = rows[0].instalment
    loan.total_interest = total_interest(rows)
    # Recomputed on the real dates: the application's figure assumed a disbursement
    # date and a first instalment that may both have moved.
    loan.apr_pct = _apr(q(loan.principal - fees), rows, disb)
    loan.principal_outstanding = loan.principal
    loan.interest_outstanding = loan.total_interest
    loan.penalties_outstanding = ZERO
    loan.charges_outstanding = ZERO
    loan.total_paid = ZERO
    # Under the effective interest method the fees are deferred, not income today.
    from .eir import is_effective

    loan.fees_deferred = fees if is_effective() else ZERO
    loan.save(update_fields=[
        "status", "fx_rate", "disbursement_date", "first_instalment_date", "maturity_date",
        "instalment_amount", "total_interest", "apr_pct", "principal_outstanding",
        "interest_outstanding", "penalties_outstanding", "charges_outstanding", "total_paid",
        "fees_deferred",
    ])

    db_txn = Transaction.objects.create(
        loan=loan, txn_type=TxnType.DISBURSEMENT, txn_date=disb, amount=q(loan.principal - fees),
        principal_component=loan.principal, method=method, reference=reference, posted_by=user,
        narration=f"Disbursement of {loan.principal} less fees {fees}",
    )
    if fees > 0:
        Transaction.objects.create(
            loan=loan, txn_type=TxnType.FEE, txn_date=disb, amount=fees, posted_by=user,
            narration="Upfront fees and charges deducted at disbursement",
        )
        charges.raise_at_disbursement(loan, user, disb, db_txn)

    # A top-up settles the loan it replaces out of its own proceeds, so the
    # borrower only ever receives the difference.
    if loan.refinanced_from_id:
        old = (Loan.objects
               .select_related("borrower", "product")
               .prefetch_related(Prefetch("instalments",
                                          queryset=Instalment.objects.order_by("number")))
               .get(pk=loan.refinanced_from_id))
        if old.status == LoanStatus.ACTIVE:
            owed = settlement_quote(old, disb)["settlement_amount"]
            net = q(loan.principal - fees)
            if owed > net:
                # The quote was taken when the top-up was captured; penalties or
                # interest since then can carry the old loan past what this one
                # advances, and the difference would have to come from nowhere.
                raise BusinessRuleError(
                    f"{old.loan_no} now takes {owed} to settle, more than the {net} this "
                    "top-up advances after fees. Raise the top-up or settle the old loan first.")
            settle_early(old, user, None, disb, method, loan.loan_no,
                         f"Settled from the proceeds of {loan.loan_no}")
            # Read by payouts.create_for: the borrower is paid only what is left.
            loan.settled_from_proceeds = owed
    return loan


def refresh_balances(loan: Loan, as_of: date | None = None, save: bool = True) -> Loan:
    """Recompute the loan's running balances and instalment statuses from the schedule,
    then write the schedule and the loan back to the database."""
    as_of = as_of or date.today()
    if loan.status == LoanStatus.WRITTEN_OFF:
        # Its balances were derecognised at the write-off and stay at zero; the
        # schedule is history now, not a measure of what is owed.
        return loan
    p = i = pen = chg = paid = ZERO
    rows = sched(loan)
    for ins in rows:
        p += ins.principal_due - ins.principal_paid
        i += ins.interest_due - ins.interest_paid
        pen += ins.penalty_due - ins.penalty_paid
        chg += ins.charge_due - ins.charge_paid
        paid += ins.total_paid
        if ins.balance <= 0:
            ins.status = InstalmentStatus.PAID
        elif ins.total_paid > 0:
            ins.status = (InstalmentStatus.OVERDUE if ins.due_date < as_of
                          else InstalmentStatus.PARTIAL)
        else:
            ins.status = (InstalmentStatus.OVERDUE if ins.due_date < as_of
                          else InstalmentStatus.PENDING)
    loan.principal_outstanding = q(p)
    loan.interest_outstanding = q(i)
    loan.penalties_outstanding = q(pen)
    loan.charges_outstanding = q(chg)
    loan.total_paid = q(paid)
    if loan.status == LoanStatus.ACTIVE and loan.total_outstanding <= 0 and rows:
        loan.status = LoanStatus.CLOSED
        last_paid = max((r.paid_date for r in rows if r.paid_date), default=None)
        loan.closed_at = (datetime.combine(last_paid, datetime.min.time(), tzinfo=timezone.utc)
                          if last_paid else datetime.now(timezone.utc))
    if save:
        if rows:
            Instalment.objects.bulk_update(rows, INSTALMENT_WRITE_FIELDS)
        loan.save(update_fields=LOAN_BALANCE_FIELDS)
    return loan


def arrears(loan: Loan, as_of: date | None = None) -> tuple[Decimal, int]:
    """(amount overdue, days since the oldest unpaid due date). None for a loan
    that is not running: a written-off loan is not "in arrears" for ever after."""
    as_of = as_of or date.today()
    if loan.status != LoanStatus.ACTIVE:
        return ZERO, 0
    amt = ZERO
    days = 0
    for ins in sched(loan):
        if ins.due_date < as_of and ins.balance > 0:
            amt += ins.balance
            days = max(days, (as_of - ins.due_date).days)
    return q(amt), days


def settlement_quote(loan: Loan, as_of: date | None = None) -> dict:
    """What it costs to close this loan today.

    Interest that has already fallen due is payable; interest on instalments not
    yet due has not been earned, so it is rebated rather than collected. The
    figure therefore sits below the raw total outstanding.
    """
    if loan.status != LoanStatus.ACTIVE:
        raise BusinessRuleError(f"Loan is {loan.status}; only active loans can be settled early")
    as_of = as_of or date.today()
    principal_due = interest_earned = interest_unearned = penalties = charges = ZERO
    for ins in sched(loan):
        principal_due += ins.principal_due - ins.principal_paid
        penalties += ins.penalty_due - ins.penalty_paid
        charges += ins.charge_due - ins.charge_paid
        unpaid_interest = ins.interest_due - ins.interest_paid
        if ins.due_date <= as_of:
            interest_earned += unpaid_interest
        else:
            interest_unearned += unpaid_interest
    payoff = q(principal_due + interest_earned + penalties + charges)
    return {
        "as_of": as_of,
        "loan_no": loan.loan_no,
        "principal_outstanding": q(principal_due),
        "interest_accrued": q(interest_earned),
        "penalties_outstanding": q(penalties),
        "charges_outstanding": q(charges),
        "interest_rebate": q(interest_unearned),
        "settlement_amount": payoff,
        "total_outstanding": q(loan.total_outstanding),
        "saving_vs_running_to_term": q(interest_unearned),
    }


def settle_early(loan: Loan, user: User, amount: Decimal | None, txn_date: date | None,
                 method: str, reference: str | None, narration: str) -> dict:
    """Rebate the unearned interest, then take the payoff figure as one repayment."""
    from .repayments import post_repayment  # local import: repayments imports this module

    as_of = txn_date or date.today()
    periods.assert_open(as_of, "This early settlement")
    quote_now = settlement_quote(loan, as_of)
    expected = quote_now["settlement_amount"]
    if amount is not None and q(Decimal(amount)) != expected:
        raise BusinessRuleError(
            f"Settlement amount must be exactly {expected}; the quote changes as interest accrues")

    rebate = quote_now["interest_rebate"]
    if rebate > 0:
        for ins in sched(loan):
            if ins.due_date > as_of:
                # Kept per instalment, so a reversal of this settlement can put
                # back exactly what was taken off.
                ins.interest_rebated = q(ins.interest_rebated + ins.interest_due
                                         - ins.interest_paid)
                ins.interest_due = ins.interest_paid
        Transaction.objects.create(
            loan=loan, txn_type=TxnType.WAIVER, txn_date=as_of, amount=rebate,
            interest_component=rebate, posted_by=user,
            narration=f"Early settlement: unearned interest of {rebate} rebated",
        )
        refresh_balances(loan, as_of)

    txn = post_repayment(loan, user, expected, as_of, method, reference,
                         narration or "Early settlement")
    return {"quote": quote_now, "transaction_id": txn.id, "status": loan.status}


def write_off(loan: Loan, user: User, narration: str) -> Loan:
    if loan.status != LoanStatus.ACTIVE:
        raise BusinessRuleError("Only active loans can be written off")
    today = date.today()
    amt = loan.total_outstanding
    Transaction.objects.create(
        loan=loan, txn_type=TxnType.WRITE_OFF, txn_date=today, amount=amt,
        principal_component=loan.principal_outstanding,
        interest_component=loan.interest_outstanding,
        penalty_component=loan.penalties_outstanding,
        charge_component=loan.charges_outstanding, narration=narration, posted_by=user,
    )
    loan.status = LoanStatus.WRITTEN_OFF
    loan.closed_at = datetime.now(timezone.utc)
    # The write-off entry took the accrued interest and the deferred fees with it.
    loan.interest_accrued = ZERO
    loan.fees_deferred = ZERO
    # Derecognised: what was owed is the WRITE_OFF transaction now (and the cap on
    # what recoveries may bring back), not a balance the loan still shows, ages
    # into arrears and adds to the borrower's exposure.
    loan.principal_outstanding = ZERO
    loan.interest_outstanding = ZERO
    loan.penalties_outstanding = ZERO
    loan.charges_outstanding = ZERO
    loan.save(update_fields=["status", "closed_at", "interest_accrued", "fees_deferred",
                             "principal_outstanding", "interest_outstanding",
                             "penalties_outstanding", "charges_outstanding"])

    # The month that carries the write-off expense carries the offsetting release
    # of the provision held against this loan.
    from .provisioning import release_on_write_off  # local: provisioning imports this module

    release_on_write_off(loan, user, today)
    return loan


def top_up_quote(old_loan: Loan, product: LoanProduct, principal: Decimal, term: int,
                 as_of: date | None = None) -> dict:
    """What a top-up would look like: settle the old loan, pay the borrower the rest."""
    if old_loan.status != LoanStatus.ACTIVE:
        raise BusinessRuleError(f"Loan {old_loan.loan_no} is {old_loan.status}; only an active "
                                f"loan can be topped up")
    # The old loan is settled out of the new one's proceeds, figure for figure, so
    # the two must be in one currency: a ZWG advance less a USD settlement is no
    # amount at all.
    old_currency = fx.normalise(old_loan.currency) or fx.base_currency()
    new_currency = fx.normalise(product.currency) or fx.base_currency()
    if old_currency != new_currency:
        raise BusinessRuleError(
            f"{old_loan.loan_no} is in {old_currency} and {product.name} lends in "
            f"{new_currency}; a top-up must be in the same currency as the loan it settles")
    as_of = as_of or date.today()
    settlement = settlement_quote(old_loan, as_of)
    new_quote = quote(product, principal, term, as_of, old_loan.borrower)
    cash_out = q(new_quote["net_disbursed"] - settlement["settlement_amount"])
    return {
        "existing_loan_no": old_loan.loan_no,
        "existing_loan_id": old_loan.id,
        "settlement_amount": settlement["settlement_amount"],
        "interest_rebate": settlement["interest_rebate"],
        "new_principal": q(principal),
        "new_term_months": term,
        "new_instalment": new_quote["instalment_amount"],
        "fees": q(new_quote["admin_fee"] + new_quote["insurance_fee"]
                  + new_quote["other_charges"]),
        "net_disbursed": new_quote["net_disbursed"],
        "cash_to_borrower": cash_out,
        "sufficient": cash_out >= 0,
        "quote": new_quote,
    }


def apply_top_up(old_loan: Loan, product: LoanProduct, principal: Decimal, term: int,
                 purpose: str | None, officer: User,
                 application_date: date | None = None) -> Loan:
    """Capture a top-up application against a running loan.

    Nothing is settled here. The old loan is paid off out of the new one's
    proceeds when the new loan is disbursed, so an application that is never
    approved leaves the borrower exactly where they were.
    """
    preview = top_up_quote(old_loan, product, principal, term, application_date)
    if not preview["sufficient"]:
        raise BusinessRuleError(
            f"{principal} is not enough to settle {old_loan.loan_no}: "
            f"{preview['net_disbursed']} would be advanced against a settlement figure of "
            f"{preview['settlement_amount']}")
    # The guarantors of the loan being settled carry over; the officer can change
    # them before the top-up is disbursed.
    return apply(old_loan.borrower, product, principal, term,
                 purpose or f"Top-up of {old_loan.loan_no}", officer, application_date,
                 refinanced_from=old_loan, group=old_loan.group,
                 guarantor_ids=[g.id for g in old_loan.guarantors.all()])


def record_recovery(loan: Loan, user: User, amount: Decimal, txn_date: date | None,
                    method: str, reference: str | None, narration: str | None) -> Transaction:
    """Money collected on a loan that was already written off.

    The loan's balances are not touched - they went to zero at write-off. The
    receipt is recorded against the loan for the borrower's history, and the
    ledger takes it to recovery income.
    """
    if loan.status != LoanStatus.WRITTEN_OFF:
        raise BusinessRuleError(
            f"Loan is {loan.status}; recoveries can only be recorded against a written-off loan")
    amount = q(Decimal(amount))
    if amount <= 0:
        raise BusinessRuleError("A recovery must be greater than zero")
    txn_date = txn_date or date.today()
    periods.assert_open(txn_date, "This recovery")

    written_off = q(sum(
        (t.amount for t in loan.transactions.filter(txn_type=TxnType.WRITE_OFF)), ZERO))
    already = q(sum(
        (t.amount for t in loan.transactions.filter(txn_type=TxnType.RECOVERY)), ZERO))
    if already + amount > written_off:
        raise BusinessRuleError(
            f"Recoveries would total {q(already + amount)}, more than the {written_off} "
            f"written off")

    return Transaction.objects.create(
        loan=loan, txn_type=TxnType.RECOVERY, txn_date=txn_date, amount=amount,
        method=method, reference=reference, posted_by=user,
        narration=narration or f"Recovery on written-off loan {loan.loan_no}",
    )


def reschedule(loan: Loan, user: User, new_term: int, new_rate: Decimal | None,
               first_due: date | None, narration: str) -> Loan:
    """Capitalise arrears + outstanding principal into a fresh schedule.
    Unpaid future interest is dropped."""
    if loan.status != LoanStatus.ACTIVE:
        raise BusinessRuleError("Only active loans can be rescheduled")
    today = date.today()
    if first_due is not None and first_due <= today:
        # A back-dated schedule is in arrears the moment it exists.
        raise BusinessRuleError("The first instalment of the new schedule must be after today")
    if new_rate is not None and new_rate < 0:
        raise BusinessRuleError("The interest rate cannot be negative")
    refresh_balances(loan)
    # The old instrument is derecognised: whatever fees were still deferred are
    # income now, and the new schedule accrues from a clean slate.
    from .eir import release_deferred_fees

    release_deferred_fees(loan, today, user, f"{loan.loan_no} rescheduled")
    overdue_interest = q(sum(
        (i.interest_due - i.interest_paid for i in sched(loan) if i.due_date < today), ZERO))
    # Snapshot what is being rolled up, so the capitalisation can be posted. The
    # loan's own columns are about to be overwritten.
    penalties_capitalised = q(loan.penalties_outstanding)
    charges_capitalised = q(loan.charges_outstanding)
    capitalised = q(overdue_interest + penalties_capitalised + charges_capitalised)

    new_principal = q(loan.principal_outstanding + capitalised)
    rate = new_rate if new_rate is not None else loan.interest_rate_pct
    first = first_due or default_first_due(
        today, loan.borrower.payday, loan.repayment_frequency,
        loan.group.meeting_day if loan.group_id else None)
    prior_paid = loan.total_paid

    loan.instalments.all().delete()
    rows = build_schedule(new_principal, rate, new_term, first, loan.rate_method,
                          loan.repayment_frequency, workdays.load())
    _create_schedule(loan, rows)

    loan.principal = new_principal
    loan.interest_rate_pct = rate
    loan.term_months = new_term
    loan.first_instalment_date = first
    loan.maturity_date = rows[-1].due_date
    loan.instalment_amount = rows[0].instalment
    loan.total_interest = total_interest(rows)
    # The new schedule's own rate on the capitalised balance. No fees are taken on a
    # reschedule, so this is the interest alone, annualised.
    loan.apr_pct = _apr(new_principal, rows, today)
    loan.principal_outstanding = new_principal
    loan.interest_outstanding = loan.total_interest
    loan.penalties_outstanding = ZERO
    loan.charges_outstanding = ZERO
    loan.total_paid = ZERO
    loan.interest_accrued = ZERO
    loan.save(update_fields=[
        "principal", "interest_rate_pct", "term_months", "first_instalment_date",
        "maturity_date", "instalment_amount", "total_interest", "apr_pct",
        "principal_outstanding", "interest_outstanding", "penalties_outstanding",
        "charges_outstanding", "total_paid", "interest_accrued",
    ])
    # The receivable grows by exactly what the penalty, charge and interest legs
    # shed. Posting this is what keeps 1100, 1300 and 1400 tied to the loan book
    # across a reschedule; without it the ledger silently understated the
    # receivable by the capitalised amount.
    Transaction.objects.create(
        loan=loan, txn_type=TxnType.CAPITALISATION, txn_date=today, amount=capitalised,
        principal_component=capitalised, interest_component=overdue_interest,
        penalty_component=penalties_capitalised, charge_component=charges_capitalised,
        posted_by=user,
        narration=(f"{narration}: capitalised {new_principal} over {new_term} "
                   f"{TERM_UNITS.get(loan.repayment_frequency, 'instalments')} at "
                   f"{rate}%/month (previously paid {prior_paid})"),
    )
    return loan


# ---------------------------------------------------------------- deletion
def deletion_blockers(loan: Loan) -> list[str]:
    """Why this loan cannot be deleted; empty when it can.

    Deleting is for a loan captured in error or as a test: it takes the loan, its
    schedule and every journal entry it raised out of the books as if it had never
    been. That is only honest while nothing outside the loan has come to rest on
    it, so each reason below is something real that would be left pointing at a
    loan that no longer exists, or a figure already signed off that would change.
    """
    from ..models import (
        InboundPayment,
        JournalEntry,
        PayrollRunLine,
        Payout,
        PayoutStatus,
        ProvisionRunLine,
        ProvisionRunStatus,
        RevaluationLine,
        StatementLine,
        TillSession,
        TillStatus,
    )

    reasons = []
    entries = JournalEntry.objects.filter(loan=loan)

    earliest = entries.order_by("entry_date").values_list("entry_date", flat=True).first()
    through = periods.closed_through()
    if earliest and through and earliest <= through:
        reasons.append(
            f"It has postings dated {earliest.isoformat()}, in a period closed through "
            f"{through.isoformat()}. Reopen the period first, or leave the loan and reverse "
            "it with a manual journal.")

    money_out = Payout.objects.filter(loan=loan, status__in=[PayoutStatus.SENT, PayoutStatus.PAID])
    if money_out.exists():
        reasons.append(
            "Its payout has been sent or paid, so real money went to the borrower. Mark the "
            "payout failed if it never arrived; otherwise recover the money properly.")

    if StatementLine.objects.filter(journal_entry__in=entries).exists():
        reasons.append(
            "One of its postings is matched to a bank statement line. Unmatch it on the "
            "Bank reconciliation page first.")

    if (loan.provision_held or loan.provision_released
            or ProvisionRunLine.objects.filter(loan=loan,
                                               run__status=ProvisionRunStatus.POSTED).exists()):
        reasons.append(
            "It is included in a posted provision run. Reverse that run on the Provisioning "
            "page first.")

    if RevaluationLine.objects.filter(loan=loan).exists():
        reasons.append("It has been restated by a currency revaluation run.")

    if InboundPayment.objects.filter(loan=loan).exists():
        reasons.append("An incoming payment has been matched to it.")

    if PayrollRunLine.objects.filter(loan=loan).exists():
        reasons.append("It appears in a payroll deduction run.")

    if Loan.objects.filter(refinanced_from=loan).exists():
        reasons.append("Another loan was a top-up of this one. Delete that loan first.")
    if (loan.refinanced_from_id and loan.status in (LoanStatus.ACTIVE, LoanStatus.CLOSED)):
        reasons.append(
            "It is a top-up that settled an earlier loan from its proceeds; deleting it would "
            "leave that loan settled by money that never existed.")

    # Cash a teller paid out or took in has already been counted in a closed drawer.
    cash = Transaction.objects.filter(loan=loan, method="cash").exclude(posted_by=None)
    for txn in cash:
        counted = TillSession.objects.filter(
            teller_id=txn.posted_by_id, opened_at__lte=txn.created_at,
            closed_at__gte=txn.created_at,
            status__in=[TillStatus.COUNTED, TillStatus.VERIFIED]).first()
        if counted:
            reasons.append(
                f"Its cash was counted in till {counted.session_no}, which is already closed.")
            break

    return reasons


def delete_loan(loan: Loan) -> dict:
    """Remove a loan captured in error, and everything it posted.

    Refused (BusinessRuleError) while `deletion_blockers` names anything. Returns a
    summary of what went, for the audit log, which keeps the record that the loan
    existed. Call inside a transaction with the loan locked.
    """
    from ..models import JournalEntry, Notification, Payout

    blockers = deletion_blockers(loan)
    if blockers:
        raise BusinessRuleError(f"{loan.loan_no} cannot be deleted: " + " ".join(blockers))

    entries = JournalEntry.objects.filter(loan=loan)
    summary = {
        "loan_no": loan.loan_no,
        "borrower": loan.borrower.full_name,
        "status": loan.status,
        "principal": str(loan.principal),
        "currency": loan.currency or "",
        "transactions": loan.transactions.count(),
        "journal_entries": entries.count(),
    }
    # Journal entries first: the ones that stand behind no transaction would
    # otherwise outlive the loan (their FK is SET_NULL) and keep it in the ledger.
    entries.delete()
    Payout.objects.filter(loan=loan).delete()          # PROTECT; only pending or failed left
    Notification.objects.filter(loan=loan).delete()
    loan.transactions.all().delete()
    loan.delete()                                      # schedule, charges, notes, security...
    return summary
