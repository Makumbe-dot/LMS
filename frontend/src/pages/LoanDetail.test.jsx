import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import { ADMIN, OFFICER, TELLER, VIEWER, renderPage, stubApi } from '../test/harness.jsx'
import LoanDetail from './LoanDetail.jsx'

/**
 * The loan page's header once carried ten buttons, a solid red Write off among
 * them. The everyday ones stay buttons; the rarer and riskier ones sit in a menu
 * that has to work from the keyboard, with write-off and (for an administrator)
 * deleting a test loan at the end.
 */

const LOAN = {
  id: 5,
  loan_no: 'LN000005',
  status: 'active',
  borrower_id: 1,
  borrower_name: 'Ruvimbo Moyo',
  product_id: 2,
  product_name: 'ZWG Salary Advance',
  currency: 'ZWG',
  principal: '10000.00',
  interest_rate_pct: '8.000',
  rate_method: 'flat',
  term_months: 1,
  repayment_frequency: 'monthly',
  instalment_amount: '10800.00',
  total_interest: '800.00',
  admin_fee: '0.00',
  insurance_fee: '0.00',
  other_charges: '0.00',
  application_date: '2026-10-01',
  approved_at: '2026-10-02T08:00:00Z',
  disbursement_date: '2026-10-03',
  first_instalment_date: '2026-10-25',
  maturity_date: '2026-10-25',
  closed_at: null,
  rejection_reason: null,
  principal_outstanding: '10000.00',
  interest_outstanding: '800.00',
  penalties_outstanding: '0.00',
  total_outstanding: '10800.00',
  total_paid: '0.00',
  arrears_amount: '0.00',
  days_in_arrears: 0,
  transactions: [],
  schedule: [],
  notes: [],
  collateral: [],
  charges: [],
  guarantors: [],
  scorecard: null,
}

function renderLoan(user, loan = LOAN, { deleteCheck = null } = {}) {
  const stubs = stubApi({
    get: {
      // Before '/api/loans/5', which every path below would otherwise match.
      '/api/loans/5/delete': deleteCheck,
      '/signature': { required: false, signed: false, stale: false, pending: false },
      '/api/loans/5': loan,
    },
  })
  renderPage(
    <Routes>
      <Route path="/loans/:id" element={<LoanDetail />} />
    </Routes>,
    { user, route: '/loans/5' },
  )
  return stubs
}

describe('the loan page actions', () => {
  it('keeps the rare and risky actions in a menu, write-off last', async () => {
    renderLoan(ADMIN)
    expect(await screen.findByRole('button', { name: 'Post repayment' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Statement' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Write off' })).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'More actions' }))
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual([
      'Agreement',
      'Top up',
      'Accrue penalties',
      'Waive penalties',
      'Reschedule',
      'Write off',
      'Delete loan',
    ])
    expect(items[0]).toHaveFocus()
  })

  it('works the menu from the keyboard', async () => {
    renderLoan(ADMIN)
    const more = await screen.findByRole('button', { name: 'More actions' })
    more.focus()
    await userEvent.keyboard('{ArrowUp}')
    expect(screen.getByRole('menuitem', { name: 'Delete loan' })).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: 'Agreement' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(more).toHaveFocus()

    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard('{End}{ArrowUp}{Enter}')
    expect(screen.getByRole('dialog', { name: 'Write off loan' })).toBeInTheDocument()
  })

  it('offers deleting a loan to administrators only', async () => {
    renderLoan(OFFICER)
    await userEvent.click(await screen.findByRole('button', { name: 'More actions' }))
    expect(screen.getByRole('menuitem', { name: 'Agreement' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Delete loan' })).toBeNull()
  })

  it('deletes a test loan once its number is typed back', async () => {
    const { postSpy } = renderLoan(ADMIN, LOAN, {
      deleteCheck: { loan_no: 'LN000005', can_delete: true, blockers: [] },
    })
    await userEvent.click(await screen.findByRole('button', { name: 'More actions' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete loan' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete LN000005' })
    const submit = within(dialog).getByRole('button', { name: 'Delete loan' })
    expect(submit).toBeDisabled()

    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Test loan')
    await userEvent.type(within(dialog).getByLabelText('Type LN000005 to confirm'), 'ln000005')
    expect(submit).toBeEnabled()
    await userEvent.click(submit)
    expect(postSpy).toHaveBeenCalledWith('/api/loans/5/delete', {
      reason: 'Test loan',
      confirm: 'ln000005',
    })
  })

  it('says why a loan cannot be deleted instead of offering to', async () => {
    renderLoan(ADMIN, LOAN, {
      deleteCheck: {
        loan_no: 'LN000005',
        can_delete: false,
        blockers: ['Its payout has been sent or paid, so real money went to the borrower.'],
      },
    })
    await userEvent.click(await screen.findByRole('button', { name: 'More actions' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete loan' }))
    const dialog = await screen.findByRole('dialog', { name: 'LN000005 cannot be deleted' })
    expect(within(dialog).getByText(/real money went to the borrower/)).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Delete loan' })).toBeNull()
  })

  it('gives a read-only user the documents and no menu of one', async () => {
    renderLoan(VIEWER)
    expect(await screen.findByRole('button', { name: 'Agreement' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Statement' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'More actions' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Post repayment' })).toBeNull()
  })

  it('shows only the dates a running loan has reached', async () => {
    renderLoan(VIEWER)
    expect(await screen.findByText('Maturity')).toBeInTheDocument()
    expect(screen.queryByText('Closed')).toBeNull()
    expect(screen.queryByText('Rejection reason')).toBeNull()
    expect(screen.getByText('1 month')).toBeInTheDocument()
  })

  it('takes a repayment on a ZWG loan in ZWG', async () => {
    renderLoan(TELLER)
    await userEvent.click(await screen.findByRole('button', { name: 'Post repayment' }))
    const dialog = screen.getByRole('dialog', { name: 'Post repayment' })
    expect(within(dialog).getByLabelText('Amount (ZWG)')).toBeInTheDocument()
  })
})
