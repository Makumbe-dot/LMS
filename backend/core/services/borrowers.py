"""Deleting a borrower captured in error or as a test.

A borrower carries no postings of their own: the money is on their loans and
savings accounts. So a borrower can go once those are gone. Loans are deleted
one by one from the loan page (services/loans.delete_loan), which has its own
guards, rather than swept away here where those guards would be easy to skip.
"""
from django.db import transaction

from ..exceptions import BusinessRuleError
from ..models import Borrower, SavingsAccount


def deletion_blockers(borrower: Borrower) -> list[str]:
    """Why this borrower cannot be deleted; empty when they can."""
    reasons = []
    loans = list(borrower.loans.order_by("id").values_list("loan_no", "status"))
    if loans:
        listed = ", ".join(f"{no} ({status.replace('_', ' ')})" for no, status in loans)
        reasons.append(
            f"They still have {len(loans)} loan(s): {listed}. Delete each loan first, from "
            "its own page (More actions > Delete loan).")
    used = SavingsAccount.objects.filter(borrower=borrower).exclude(
        transactions__isnull=True).values_list("account_no", flat=True).distinct()
    if used:
        reasons.append(
            f"Savings account(s) {', '.join(used)} have transactions, so money has moved "
            "through them.")
    return reasons


def delete_borrower(borrower: Borrower) -> dict:
    """Remove the borrower and what hangs off them: documents (and their files),
    guarantors, screening hits, group memberships, portal access, messages and
    unused savings accounts. Refused while `deletion_blockers` names anything.
    Call inside a transaction with the borrower locked."""
    blockers = deletion_blockers(borrower)
    if blockers:
        raise BusinessRuleError(f"{borrower.full_name} cannot be deleted: " + " ".join(blockers))

    summary = {
        "borrower_no": borrower.borrower_no,
        "name": borrower.full_name,
        "national_id": borrower.national_id or "",
        "documents": borrower.documents.count(),
    }
    files = [doc.file for doc in borrower.documents.all() if doc.file]
    SavingsAccount.objects.filter(borrower=borrower).delete()  # PROTECT; only unused ones left
    borrower.delete()

    def remove_files():
        for f in files:
            try:
                f.storage.delete(f.name)
            except OSError:
                pass  # the record is gone either way; a locked file is left for housekeeping

    # Only once the deletion has committed: a rollback must not leave a borrower
    # whose documents have lost their files.
    transaction.on_commit(remove_files)
    return summary
