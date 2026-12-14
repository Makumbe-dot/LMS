"""Defects found in the system audit of 2026-11-29, each pinned by a test.

One test per fix, named for what goes wrong without it.
"""
import io
from datetime import date
from decimal import Decimal

import openpyxl
from django.test import override_settings

from core.exceptions import BusinessRuleError
from core.exports import Sheet, workbook_bytes
from core.models import (
    Borrower,
    JobRun,
    JournalEntry,
    Loan,
    Notification,
    NotificationChannel,
    NotificationKind,
    NotificationStatus,
    Payout,
    Transaction,
    TxnType,
)
from core.services import campaigns, golive, jobs, notifications, provisioning
from core.services import ledger as gl
from core.views.helpers import _csv_safe

from .fixtures import LoanFixtures
from .test_provisioning import ProvisionBase


def dec(value) -> Decimal:
    return Decimal(str(value))


class TopUpPayoutTests(LoanFixtures):
    def test_the_borrower_is_paid_only_what_is_left_after_the_old_loan_is_settled(self):
        old = self.make_loan(principal=1000, term=6, disbursed="2026-03-01")
        applied = self.officer.post(f"/api/loans/{old['id']}/top-up", {
            "product_id": self.product["id"], "principal": 3000, "term_months": 12,
            "application_date": "2026-04-10",
        }, format="json")
        self.assertEqual(applied.status_code, 201, applied.content)
        new_id = applied.json()["id"]
        self.admin.post(f"/api/loans/{new_id}/approve")
        response = self.officer.post(f"/api/loans/{new_id}/disburse",
                                     {"disbursement_date": "2026-04-10"}, format="json")
        self.assertEqual(response.status_code, 200, response.content)

        new = Loan.objects.get(pk=new_id)
        settled = Transaction.objects.get(loan_id=old["id"], txn_type=TxnType.REPAYMENT,
                                          reference=new.loan_no).amount
        self.assertGreater(settled, 0)
        payout = Payout.objects.get(loan=new)
        # Not the whole net advance: that paid the old loan's settlement twice.
        self.assertEqual(payout.amount, new.principal - new.upfront_fees - settled)


class ReversalTests(LoanFixtures):
    def test_a_repayment_from_before_a_reschedule_cannot_be_reversed(self):
        loan = self.make_loan(disbursed="2026-03-01")
        txn = self.repay(loan, "200.00", "2026-04-01")
        response = self.admin.post(f"/api/loans/{loan['id']}/reschedule",
                                   {"new_term_months": 12}, format="json")
        self.assertEqual(response.status_code, 200, response.content)

        response = self.admin.post(f"/api/loans/{loan['id']}/transactions/{txn['id']}/reverse",
                                   {"narration": "bounced"}, format="json")
        self.assertEqual(response.status_code, 400, response.content)
        self.assertIn("rescheduled", response.json()["detail"])
        self.assertTrue(gl.reconciliation()["agrees"])

    def test_a_reschedule_cannot_start_in_the_past(self):
        loan = self.make_loan(disbursed="2026-03-01")
        response = self.admin.post(f"/api/loans/{loan['id']}/reschedule", {
            "new_term_months": 12, "first_instalment_date": "2026-01-01",
        }, format="json")
        self.assertEqual(response.status_code, 400, response.content)


class OutboxTests(LoanFixtures):
    def queue(self, borrower, channel):
        return Notification.objects.create(
            borrower=borrower, kind=NotificationKind.BULK, channel=channel,
            to_address=borrower.phone, body="Hello", scheduled_for=date.today(),
            dedupe_key=f"audit-test:{channel}")

    @override_settings(MESSAGE_WHATSAPP_BACKEND="off")
    def test_a_whatsapp_message_with_whatsapp_off_goes_by_sms_and_stops_nothing(self):
        borrower = Borrower.objects.get(pk=self.make_borrower()["id"])
        whatsapp = self.queue(borrower, NotificationChannel.WHATSAPP)
        behind = self.queue(borrower, NotificationChannel.SMS)

        result = notifications.send()

        self.assertEqual(result["sent"], 2)
        whatsapp.refresh_from_db()
        behind.refresh_from_db()
        self.assertEqual(whatsapp.channel, NotificationChannel.SMS)
        self.assertEqual((whatsapp.status, behind.status),
                         (NotificationStatus.SENT, NotificationStatus.SENT))

    def test_a_bulk_message_refuses_a_number_format_it_cannot_apply(self):
        with self.assertRaises(BusinessRuleError):
            campaigns._validate_text("You owe {outstanding:,.2f}")


class ProvisionReleaseRepostTests(ProvisionBase):
    def test_a_rebuild_reposts_the_release_made_at_write_off(self):
        self.book("2026-03-31")
        self.assertEqual(provisioning.ledger_provision(), dec("10.00"))
        response = self.admin.post(f"/api/loans/{self.loan['id']}/write-off",
                                   {"narration": "gone"}, format="json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(provisioning.ledger_provision(), dec("0.00"))

        JournalEntry.objects.all().delete()
        gl.backfill()

        # Without the release re-posted, 1900 came back at the run's 10.00 against
        # a book of nothing.
        self.assertEqual(provisioning.ledger_provision(), dec("0.00"))
        self.assertTrue(gl.reconciliation()["agrees"])


class SignInTests(LoanFixtures):
    @override_settings(LOGIN_MAX_ATTEMPTS=3, LOGIN_LOCKOUT_MINUTES=15)
    def test_a_locked_account_looks_like_any_other_to_a_wrong_password(self):
        from rest_framework.test import APIClient

        client = APIClient()
        for _ in range(3):
            client.post("/api/auth/login", {"username": "teller", "password": "nope"},
                        format="json")
        wrong = client.post("/api/auth/login", {"username": "teller", "password": "nope"},
                            format="json")
        unknown = client.post("/api/auth/login", {"username": "nobody", "password": "nope"},
                              format="json")
        self.assertEqual((wrong.status_code, wrong.json()),
                         (unknown.status_code, unknown.json()))
        right = client.post("/api/auth/login", {"username": "teller", "password": "teller123"},
                            format="json")
        self.assertEqual(right.status_code, 403)


class MonthlyJobTests(LoanFixtures):
    def test_a_monthly_job_missed_on_the_first_runs_later_dated_the_first(self):
        runs = jobs.run_due(date(2026, 5, 3))
        monthly = {run.job: run for run in runs if jobs.BY_KEY[run.job].schedule == jobs.MONTHLY}
        self.assertEqual(set(monthly), {"savings_interest", "borrowing_interest", "provisions"})
        self.assertTrue(all(run.as_of == date(2026, 5, 1) for run in monthly.values()))
        # and not again that month
        self.assertFalse(any(jobs.BY_KEY[run.job].schedule == jobs.MONTHLY
                             for run in jobs.run_due(date(2026, 5, 4))))
        self.assertEqual(JobRun.objects.filter(job="provisions").count(), 1)

    def test_an_ordinary_mid_month_day_does_not_start_them(self):
        runs = jobs.run_due(date(2026, 5, 20))
        self.assertFalse(any(jobs.BY_KEY[run.job].schedule == jobs.MONTHLY for run in runs))


class GoLiveTests(LoanFixtures):
    @override_settings(MESSAGE_TEST_RECIPIENT="0780000000")
    def test_test_mode_is_not_ready_for_go_live(self):
        check = next(c for c in golive.checks() if c["key"] == "test_mode")
        self.assertEqual(check["status"], golive.FAIL)


class ExportTests(LoanFixtures):
    def test_text_that_looks_like_a_formula_stays_text(self):
        data = workbook_bytes([Sheet("Borrowers", [{"name": '=HYPERLINK("http://x","y")',
                                                    "notes": "pasted\x0bfrom Word"}])])
        sheet = openpyxl.load_workbook(io.BytesIO(data)).active
        cells = [c for row in sheet.iter_rows() for c in row if c.value]
        named = next(c for c in cells if str(c.value).startswith("=HYPERLINK"))
        self.assertEqual(named.data_type, "s")
        self.assertIn("pastedfrom Word", [c.value for c in cells])

    def test_a_csv_cell_cannot_start_a_formula(self):
        self.assertEqual(_csv_safe("=1+1"), "'=1+1")
        self.assertEqual(_csv_safe("@SUM(A1)"), "'@SUM(A1)")
        self.assertEqual(_csv_safe("Tariro"), "Tariro")
        self.assertEqual(_csv_safe(Decimal("-5")), Decimal("-5"))


class BestPracticeTests(LoanFixtures):
    """The follow-up of 2026-11-30: five behaviours moved to best practice."""

    def test_a_bounced_early_settlement_puts_the_rebated_interest_back(self):
        loan = self.make_loan(principal=1000, term=6, disbursed=date.today().isoformat())
        before = self.admin.get(f"/api/loans/{loan['id']}").json()
        quote = self.admin.get(f"/api/loans/{loan['id']}/settlement-quote").json()
        self.assertGreater(dec(quote["interest_rebate"]), 0)
        settled = self.teller.post(f"/api/loans/{loan['id']}/settle", {
            "amount": quote["settlement_amount"], "method": "cash"}, format="json")
        self.assertEqual(settled.status_code, 200, settled.content)
        payment = Transaction.objects.get(loan_id=loan["id"], txn_type=TxnType.REPAYMENT)

        response = self.admin.post(f"/api/loans/{loan['id']}/transactions/{payment.id}/reverse",
                                   {"narration": "cheque bounced"}, format="json")
        self.assertEqual(response.status_code, 200, response.content)

        after = self.admin.get(f"/api/loans/{loan['id']}").json()
        self.assertEqual(after["status"], "active")
        # The contract as it stood: the rebate was for settling, and it did not.
        self.assertEqual(dec(after["interest_outstanding"]), dec(before["interest_outstanding"]))
        self.assertEqual(dec(after["total_outstanding"]), dec(before["total_outstanding"]))
        self.assertTrue(gl.reconciliation()["agrees"])

    def test_a_written_off_loan_shows_nothing_owed_and_no_arrears(self):
        loan = self.make_loan(disbursed="2026-03-01")
        response = self.admin.post(f"/api/loans/{loan['id']}/write-off",
                                   {"narration": "gone"}, format="json")
        self.assertEqual(response.status_code, 200, response.content)
        detail = self.admin.get(f"/api/loans/{loan['id']}").json()
        self.assertEqual(dec(detail["total_outstanding"]), dec(0))
        self.assertEqual(detail["days_in_arrears"], 0)
        # what was written off stays on record, and caps what recoveries may bring back
        written_off = Transaction.objects.get(loan_id=loan["id"], txn_type=TxnType.WRITE_OFF)
        self.assertGreater(written_off.amount, 0)
        self.assertTrue(gl.reconciliation()["agrees"])

    def test_money_is_a_string_even_from_a_plain_report(self):
        self.make_loan()
        rows = self.admin.get("/api/ledger/trial-balance").json()["rows"]
        self.assertTrue(rows)
        self.assertTrue(all(isinstance(r["balance"], str) for r in rows))

    def test_the_rate_limit_table_exists_for_every_worker_to_share(self):
        from django.db import connection

        self.assertIn("lms_cache", connection.introspection.table_names())

    def test_a_borrower_is_found_by_first_name_and_surname_together(self):
        self.make_borrower(first_name="Tariro", last_name="Dube")
        self.make_borrower(first_name="Tariro", last_name="Moyo")
        found = self.officer.get("/api/borrowers?q=tariro dube").json()["results"]
        self.assertEqual([(b["first_name"], b["last_name"]) for b in found], [("Tariro", "Dube")])


class RbzRateTests(LoanFixtures):
    """Rates are keyed as the Reserve Bank quotes them: ZWG per 1 USD, the mid rate."""

    def test_the_rbz_mid_rate_is_stored_with_the_rate_worked_out_from_it(self):
        response = self.admin.post("/api/currencies/rates", {
            "code": "zwg", "rate_date": "2026-12-11", "quoted_rate": "26.7543",
            "note": "RBZ interbank mid rate"}, format="json")
        self.assertEqual(response.status_code, 201, response.content)
        row = response.json()
        self.assertEqual((row["code"], row["quoted_rate"], row["rate"]),
                         ("ZWG", "26.754300", "0.037377"))

    def test_a_rate_needs_a_figure(self):
        response = self.admin.post("/api/currencies/rates", {
            "code": "ZWG", "rate_date": "2026-12-11"}, format="json")
        self.assertEqual(response.status_code, 400)

    def test_a_zig_salary_is_measured_against_the_instalment_at_the_rbz_rate(self):
        self.admin.post("/api/currencies/rates", {
            "code": "ZWG", "rate_date": "2026-01-01", "quoted_rate": "25.0000"}, format="json")
        usd = self.make_borrower(net_salary=1000)
        zig = self.make_borrower(net_salary=25000, income_currency="zwg")
        self.assertEqual(zig["income_currency"], "ZWG")

        def affordability(borrower):
            response = self.officer.post("/api/loans/quote", {
                "product_id": self.product["id"], "principal": 1000, "term_months": 6,
                "borrower_id": borrower["id"]}, format="json")
            self.assertEqual(response.status_code, 200, response.content)
            return response.json()["affordability_pct"]

        # ZWG 25,000 at 25 to the dollar is USD 1,000: the same share of income.
        self.assertEqual(affordability(zig), affordability(usd))

    def test_an_income_currency_needs_a_rate(self):
        response = self.officer.post("/api/borrowers", {
            "first_name": "No", "last_name": "Rate", "national_id": "63-999999Z63",
            "phone": "0771999999", "net_salary": 1000, "income_currency": "ZAR",
            "payday": 25}, format="json")
        self.assertEqual(response.status_code, 400)
        self.assertIn("No exchange rate for ZAR", response.json()["detail"])
