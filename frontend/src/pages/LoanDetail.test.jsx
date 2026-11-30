import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import { ADMIN, TELLER, VIEWER, renderPage, stubApi } from '../test/harness.jsx'
import LoanDetail from './LoanDetail.jsx'

/**
 * The loan page's header once carried ten buttons, a solid red Write off among
 * them. The everyday ones stay buttons; the rarer and riskier ones sit in a menu
 * that has to work from the keyboard, with write-off last.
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

function renderLoan(user, loan = LOAN) {
  stubApi({
    get: {
      '/signature': { required: false, signed: false, stale: false, pending: false },
      '/api/loans/5': loan,
    },
  })
  return renderPage(
    <Routes>
      <Route path="/loans/:id" element={<LoanDetail />} />
    </Routes>,
    { user, route: '/loans/5' },
  )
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
    ])
    expect(items[0]).toHaveFocus()
  })

  it('works the menu from the keyboard', async () => {
    renderLoan(ADMIN)
    const more = await screen.findByRole('button', { name: 'More actions' })
    more.focus()
    await userEvent.keyboard('{ArrowUp}')
    expect(screen.getByRole('menuitem', { name: 'Write off' })).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: 'Agreement' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(more).toHaveFocus()

    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard('{End}{Enter}')
    expect(screen.getByRole('dialog', { name: 'Write off loan' })).toBeInTheDocument()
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
