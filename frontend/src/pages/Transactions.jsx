import { useState } from 'react'
import { useNavigate } from 'react-router-dom'

import DataTable from '../components/DataTable.jsx'
import { useToast } from '../components/Toast.jsx'
import { ExportButtons, Badge, ErrorBanner, Loading, PageHeader } from '../components/ui.jsx'
import { qs } from '../lib/api.js'
import { firstOfMonth, fmt, humanise, money, num, plural, today } from '../lib/format.js'
import { useApi } from '../lib/useApi.js'

const TYPES = ['disbursement', 'repayment', 'penalty', 'fee', 'waiver', 'write_off', 'reversal']

/** How a type's total reads in the header: "216.58 repaid". */
const TOTAL_WORDS = {
  disbursement: 'disbursed',
  repayment: 'repaid',
  penalty: 'penalties charged',
  fee: 'fees charged',
  waiver: 'waived',
  write_off: 'written off',
  reversal: 'in reversals',
}

/**
 * The header's totals: one per type, and per currency when the rows carry it,
 * leaving out reversed entries. Repayments received and penalties charged are not
 * one number, and an amount is in its loan's currency, so it is only labelled
 * with a currency the row states.
 */
function totalsLine(rows) {
  const sums = new Map()
  for (const r of rows) {
    if (r.reversed) continue
    const key = `${r.type}|${r.currency || ''}`
    sums.set(key, (sums.get(key) ?? 0) + (num(r.amount) ?? 0))
  }
  const rank = (key) => {
    const at = TYPES.indexOf(key.split('|')[0])
    return at === -1 ? TYPES.length : at
  }
  return [...sums.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([key, sum]) => {
      const [txnType, code] = key.split('|')
      const figure = code ? money(sum, code) : fmt(sum)
      return `${figure} ${TOTAL_WORDS[txnType] || humanise(txnType).toLowerCase()}`
    })
    .join(' · ')
}

export default function Transactions() {
  const navigate = useNavigate()
  const { toastError } = useToast()
  const [start, setStart] = useState(firstOfMonth())
  const [end, setEnd] = useState(today())
  const [type, setType] = useState('')

  const path = `/api/reports/transactions${qs({ start, end, txn_type: type })}`
  const { data, error, loading, reload } = useApi(path)

  const rows = data || []
  const totals = totalsLine(rows)

  return (
    <>
      <PageHeader
        title="Transactions"
        meta={
          data
            ? `${plural(rows.length, 'posting')}${
                totals ? `: ${totals}, excluding reversed entries` : ''
              }`
            : undefined
        }
      >
        <label className="check">
          From&nbsp;
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </label>
        <label className="check">
          To&nbsp;
          <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
        </label>
        <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Filter by type">
          <option value="">All types</option>
          {TYPES.map((t) => (
            <option key={t} value={t}>
              {humanise(t)}
            </option>
          ))}
        </select>
        <button type="button" className="btn" onClick={reload}>
          Refresh
        </button>
        <ExportButtons path={path} name={'transactions'} />
      </PageHeader>

      <ErrorBanner error={error} onRetry={reload} />
      {loading && !data ? (
        <Loading what="Loading transactions" />
      ) : (
        <DataTable
          caption="Transactions"
          rows={rows}
          onRowClick={(r) => navigate(`/loans/${r.loan_id}`)}
          empty="No postings in this window"
          columns={[
            { key: 'date', header: 'Date', render: (r) => r.date },
            { key: 'loan', header: 'Loan', render: (r) => r.loan_no },
            { key: 'borrower', header: 'Borrower', render: (r) => r.borrower },
            { key: 'type', header: 'Type', render: (r) => <Badge value={r.type} /> },
            { key: 'amount', header: 'Amount', num: true, render: (r) => fmt(r.amount) },
            { key: 'principal', header: 'Principal', num: true, render: (r) => fmt(r.principal) },
            { key: 'interest', header: 'Interest', num: true, render: (r) => fmt(r.interest) },
            { key: 'penalty', header: 'Penalty', num: true, render: (r) => fmt(r.penalty) },
            { key: 'method', header: 'Method', render: (r) => humanise(r.method) || '-' },
            { key: 'ref', header: 'Ref', render: (r) => r.reference || '-' },
            {
              key: 'reversed',
              header: '',
              render: (r) => (r.reversed ? <span className="tag-danger">Reversed</span> : ''),
            },
          ]}
        />
      )}
    </>
  )
}
