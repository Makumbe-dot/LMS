"""Deleting a loan captured in error or as a test: administrators only, and only
while nothing real has come to rest on it."""
from core.models import AuditLog, JournalEntry, Loan, Payout, PayoutStatus, Transaction
from core.services import ledger as gl
from core.services import periods

from .fixtures import LoanFixtures


class LoanDeleteTests(LoanFixtures):
    def delete(self, loan, client=None, reason="Test loan", confirm=None):
        return (client or self.admin).post(f"/api/loans/{loan['id']}/delete", {
            "reason": reason, "confirm": loan["loan_no"] if confirm is None else confirm,
        }, format="json")

    def test_a_pending_loan_goes_and_the_audit_log_remembers_it(self):
        loan = self.make_loan(disbursed=None)
        response = self.delete(loan)
        self.assertEqual(response.status_code, 204, response.content)
        self.assertFalse(Loan.objects.filter(pk=loan["id"]).exists())
        note = AuditLog.objects.get(action="delete", entity="loan", entity_id=loan["id"])
        self.assertIn(loan["loan_no"], note.detail)
        self.assertIn("Test loan", note.detail)

    def test_a_disbursed_loan_leaves_the_books_as_if_it_never_was(self):
        keep = self.make_loan(disbursed="2026-03-01")
        self.repay(keep, "200.00", "2026-04-01")
        before = JournalEntry.objects.count()

        loan = self.make_loan(disbursed="2026-03-01")
        self.repay(loan, "150.00", "2026-04-01")
        self.assertGreater(JournalEntry.objects.count(), before)

        response = self.delete(loan)
        self.assertEqual(response.status_code, 204, response.content)
        self.assertFalse(Transaction.objects.filter(loan_id=loan["id"]).exists())
        self.assertEqual(JournalEntry.objects.count(), before)
        self.assertTrue(gl.reconciliation()["agrees"])
        self.assertEqual(Loan.objects.filter(pk=keep["id"]).count(), 1)

    def test_a_written_off_test_loan_can_still_be_deleted(self):
        loan = self.make_loan(disbursed="2026-03-01")
        response = self.admin.post(f"/api/loans/{loan['id']}/write-off",
                                   {"narration": "Test loan"}, format="json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(self.delete(loan).status_code, 204)
        self.assertFalse(JournalEntry.objects.filter(loan_id=loan["id"]).exists())
        self.assertFalse(JournalEntry.objects.exists())
        self.assertTrue(gl.reconciliation()["agrees"])

    def test_a_pending_payout_goes_with_the_loan(self):
        loan = self.make_loan(disbursed=None)
        response = self.officer.post(f"/api/loans/{loan['id']}/disburse",
                                     {"method": "mobile_money",
                                      "disbursement_date": "2026-03-01"}, format="json")
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(Payout.objects.count(), 1)
        self.assertEqual(self.delete(loan).status_code, 204)
        self.assertFalse(Payout.objects.exists())

    def test_a_paid_payout_keeps_the_loan(self):
        loan = self.make_loan(disbursed=None)
        self.officer.post(f"/api/loans/{loan['id']}/disburse",
                          {"method": "mobile_money", "disbursement_date": "2026-03-01"},
                          format="json")
        Payout.objects.update(status=PayoutStatus.PAID)

        check = self.admin.get(f"/api/loans/{loan['id']}/delete").json()
        self.assertFalse(check["can_delete"])
        self.assertIn("real money", check["blockers"][0])
        response = self.delete(loan)
        self.assertEqual(response.status_code, 400, response.content)
        self.assertTrue(Loan.objects.filter(pk=loan["id"]).exists())

    def test_postings_in_a_closed_period_keep_the_loan(self):
        loan = self.make_loan(disbursed="2026-03-01")
        periods.close_period(2026, 3, user=None)
        response = self.delete(loan)
        self.assertEqual(response.status_code, 400, response.content)
        self.assertIn("closed", response.json()["detail"])

    def test_the_loan_number_must_be_typed_back(self):
        loan = self.make_loan(disbursed=None)
        response = self.delete(loan, confirm="LN-WRONG")
        self.assertEqual(response.status_code, 400, response.content)
        self.assertTrue(Loan.objects.filter(pk=loan["id"]).exists())

    def test_a_reason_is_required(self):
        loan = self.make_loan(disbursed=None)
        self.assertEqual(self.delete(loan, reason="  ").status_code, 400)

    def test_only_an_administrator_may_delete(self):
        loan = self.make_loan(disbursed=None)
        self.assertEqual(self.delete(loan, client=self.officer).status_code, 403)
        self.assertEqual(self.officer.get(f"/api/loans/{loan['id']}/delete").status_code, 403)
        self.assertTrue(Loan.objects.filter(pk=loan["id"]).exists())
