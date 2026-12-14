"""Daily penalty accrual on overdue instalments.

Penalty = overdue instalment balance (principal + interest unpaid) x product daily rate x days,
starting after the product's grace period. Idempotent: each instalment records the last date
penalties were accrued to, so running the job twice on the same day charges nothing extra."""
from datetime import date, timedelta
from decimal import Decimal

from django.db import transaction as db_transaction
from django.db.models import Prefetch

from ..exceptions import BusinessRuleError
from ..models import Instalment, Loan, LoanStatus, Transaction, TxnType
from . import periods
from .amortisation import q
from .loans import refresh_balances, sched

ZERO = Decimal("0")


def active_loans_for_accrual():
    return (Loan.objects
            .filter(status=LoanStatus.ACTIVE)
            .select_related("product", "borrower")
            .prefetch_related(Prefetch("instalments", queryset=Instalment.objects.order_by("number"))))


def accrue_penalties(as_of: date | None = None, loan: Loan | None = None) -> dict:
    as_of = as_of or date.today()
    # Refuse the whole run up front rather than part-way down the loan book. The
    # nightly script passes --skip-closed so a month closed on the 1st does not
    # fail that evening's batch.
    periods.assert_open(as_of, "Penalty accrual")
    if loan is not None:
        # A written-off loan has left the book 1300 reconciles against.
        if loan.status != LoanStatus.ACTIVE:
            raise BusinessRuleError(f"Loan is {loan.status}; penalties accrue on active loans only")
        pen = _accrue_one(loan, as_of)
        return {"as_of": as_of.isoformat(), "loans_penalised": int(pen > 0),
                "total_penalties": q(pen)}

    total = ZERO
    touched = 0
    for loan_id in list(active_loans_for_accrual().values_list("pk", flat=True)):
        # One loan at a time, each locked and read afresh: the run rewrites every
        # paid column through refresh_balances, so working from a copy of the book
        # taken when the run began would wipe out any repayment taken meanwhile.
        with db_transaction.atomic():
            Loan.objects.select_for_update().filter(pk=loan_id).values_list("pk", flat=True).first()
            ln = active_loans_for_accrual().filter(pk=loan_id).first()
            if ln is None:   # settled or written off since the run began
                continue
            pen = _accrue_one(ln, as_of)
        if pen > 0:
            total += pen
            touched += 1
    return {"as_of": as_of.isoformat(), "loans_penalised": touched, "total_penalties": q(total)}


def _accrue_one(ln: Loan, as_of: date) -> Decimal:
    product = ln.product
    rate = Decimal(product.penalty_rate_pct_per_day) / 100
    loan_pen = ZERO
    for ins in sched(ln):
        unpaid = ((ins.principal_due - ins.principal_paid)
                  + (ins.interest_due - ins.interest_paid))
        if unpaid <= 0:
            continue
        start = ins.last_penalty_date or (ins.due_date + timedelta(days=product.grace_days))
        if as_of <= start:
            continue
        days = (as_of - start).days
        pen = q(unpaid * rate * days)
        if pen > 0:
            ins.penalty_due += pen
            loan_pen += pen
        ins.last_penalty_date = as_of
    if loan_pen > 0:
        Transaction.objects.create(
            loan=ln, txn_type=TxnType.PENALTY, txn_date=as_of, amount=loan_pen,
            penalty_component=loan_pen,
            narration=f"Late payment penalty accrued to {as_of.isoformat()}",
        )
    refresh_balances(ln, as_of)
    return loan_pen
