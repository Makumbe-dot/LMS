import { useNavigate } from 'react-router-dom'

import { currencyOf, isForeign } from '../lib/currency.js'
import { fmt, num, pct, termShort } from '../lib/format.js'
import DataTable from './DataTable.jsx'
import { Badge } from './ui.jsx'

const GRADE_CLASS = { A: 'tag-ok', B: 'tag-ok', C: 'tag-warn', D: 'tag-warn', E: 'tag-danger' }

/**
 * A figure in the loan's currency. A loan in another currency says so on every
 * money cell, or a ZWG instalment beside USD ones reads as dollars; the code is
 * small and muted to keep the column narrow. Newer loans store the
 * organisation's own code too, so this compares rather than tests for blank.
 */
function amount(loan, value) {
  if (!isForeign(loan.currency) || num(value) === null) return fmt(value)
  return (
    <>
      <small className="muted">{currencyOf(loan.currency)}</small> {fmt(value)}
    </>
  )
}

/** The loan listing, shared by the loans page and a borrower's history. */
export default function LoanTable({ loans, empty = 'No loans' }) {
  const navigate = useNavigate()

  const columns = [
    { key: 'loan_no', header: 'Loan no.', render: (r) => r.loan_no },
    {
      // The product under the name: thirteen columns did not fit a laptop screen.
      key: 'borrower',
      header: 'Borrower',
      render: (r) => (
        <>
          <div>{r.borrower_name}</div>
          <small className="muted">{r.product_name}</small>
        </>
      ),
    },
    { key: 'status', header: 'Status', render: (r) => <Badge value={r.status} /> },
    {
      key: 'grade',
      header: 'Grade',
      render: (r) =>
        r.credit_grade ? (
          <span className={GRADE_CLASS[r.credit_grade] || ''} title={`Score ${r.credit_score}/100`}>
            {r.credit_grade}
          </span>
        ) : (
          '-'
        ),
    },
    {
      key: 'principal',
      header: 'Principal',
      num: true,
      render: (r) => amount(r, r.principal),
    },
    { key: 'rate', header: 'Rate', num: true, render: (r) => pct(r.interest_rate_pct) },
    {
      key: 'term',
      header: 'Term',
      num: true,
      render: (r) => termShort(r.term_months, r.repayment_frequency),
    },
    {
      key: 'instalment',
      header: 'Instalment',
      num: true,
      render: (r) => amount(r, r.instalment_amount),
    },
    {
      key: 'outstanding',
      header: 'Outstanding',
      num: true,
      render: (r) => amount(r, r.total_outstanding),
    },
    {
      key: 'arrears',
      header: 'Arrears',
      num: true,
      render: (r) =>
        (num(r.arrears_amount) ?? 0) > 0 ? (
          <span className="tag-danger">
            {amount(r, r.arrears_amount)} ({r.days_in_arrears}d)
          </span>
        ) : (
          '-'
        ),
    },
    {
      key: 'dates',
      header: 'Disbursed',
      render: (r) =>
        r.disbursement_date ? (
          <>
            <div>{r.disbursement_date}</div>
            {r.maturity_date ? <small className="muted">to {r.maturity_date}</small> : null}
          </>
        ) : (
          '-'
        ),
    },
  ]

  return (
    <DataTable
      caption="Loans"
      columns={columns}
      rows={loans}
      onRowClick={(row) => navigate(`/loans/${row.id}`)}
      empty={empty}
    />
  )
}
