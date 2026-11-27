import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { TELLER, renderPage, stubApi } from '../test/harness.jsx'
import Payroll from './Payroll.jsx'

const LINE = {
  loan_id: 9,
  loan_no: 'LN-000009',
  instalment_no: 2,
  employer: 'Ministry of Health',
  employee_no: 'E1',
  borrower: 'Tendai Moyo',
  national_id: '63-123456A42',
  due_date: '2026-11-25',
  amount_due: '197.02',
  already_paid: '0.00',
  deduct: '197.02',
}

describe('the payroll deductions page', () => {
  it('heads the schedule and counts it in words', async () => {
    stubApi({
      get: {
        '/api/reports/employers': [
          { employer: 'Ministry of Health', active_loans: 1, total_outstanding: '591.06' },
        ],
        '/api/reports/payroll': [LINE],
        '/api/payroll/runs': [],
      },
    })
    renderPage(<Payroll />, { user: TELLER })

    expect(await screen.findByText(/^1 deduction totalling/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Deduction schedule' })).toBeInTheDocument()
    // The returns card says how to choose an employer, not only in a tooltip.
    expect(screen.getByText(/click its row/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Check a return' })).toBeDisabled()
  })
})
