"""Deleting a borrower captured in error or as a test: administrators only, and
only once their loans are gone and no savings money has moved."""
from core.models import AuditLog, Borrower

from .fixtures import LoanFixtures


class BorrowerDeleteTests(LoanFixtures):
    def delete(self, borrower, client=None, reason="Test borrower", confirm=None):
        return (client or self.admin).post(f"/api/borrowers/{borrower['id']}/delete", {
            "reason": reason,
            "confirm": borrower["borrower_no"] if confirm is None else confirm,
        }, format="json")

    def test_a_borrower_without_loans_goes_and_the_audit_log_remembers_them(self):
        borrower = self.make_borrower()
        response = self.admin.post(f"/api/borrowers/{borrower['id']}/guarantors", {
            "full_name": "A Guarantor", "national_id": "63-999999A63", "phone": "0771999999",
        }, format="json")
        self.assertEqual(response.status_code, 201, response.content)

        self.assertTrue(self.admin.get(f"/api/borrowers/{borrower['id']}/delete")
                        .json()["can_delete"])
        response = self.delete(borrower)
        self.assertEqual(response.status_code, 204, response.content)
        self.assertFalse(Borrower.objects.filter(pk=borrower["id"]).exists())
        note = AuditLog.objects.get(action="delete", entity="borrower", entity_id=borrower["id"])
        self.assertIn(borrower["borrower_no"], note.detail)
        self.assertIn("Test borrower", note.detail)

    def test_a_borrower_with_a_loan_stays_until_the_loan_is_deleted(self):
        loan = self.make_loan(disbursed="2026-03-01")
        borrower = self.admin.get(f"/api/borrowers/{loan['borrower_id']}").json()

        check = self.admin.get(f"/api/borrowers/{borrower['id']}/delete").json()
        self.assertFalse(check["can_delete"])
        self.assertIn(loan["loan_no"], check["blockers"][0])
        self.assertEqual(self.delete(borrower).status_code, 400)

        response = self.admin.post(f"/api/loans/{loan['id']}/delete",
                                   {"reason": "Test", "confirm": loan["loan_no"]}, format="json")
        self.assertEqual(response.status_code, 204, response.content)
        self.assertEqual(self.delete(borrower).status_code, 204)
        self.assertFalse(Borrower.objects.filter(pk=borrower["id"]).exists())

    def test_the_borrower_number_must_be_typed_back_with_a_reason(self):
        borrower = self.make_borrower()
        self.assertEqual(self.delete(borrower, confirm="B-WRONG").status_code, 400)
        self.assertEqual(self.delete(borrower, reason=" ").status_code, 400)
        self.assertTrue(Borrower.objects.filter(pk=borrower["id"]).exists())

    def test_only_an_administrator_may_delete(self):
        borrower = self.make_borrower()
        self.assertEqual(self.delete(borrower, client=self.officer).status_code, 403)
        self.assertEqual(self.officer.get(f"/api/borrowers/{borrower['id']}/delete")
                         .status_code, 403)
        self.assertTrue(Borrower.objects.filter(pk=borrower["id"]).exists())
