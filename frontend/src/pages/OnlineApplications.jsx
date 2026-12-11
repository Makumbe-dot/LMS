import { useState } from 'react'
import { useNavigate } from 'react-router-dom'

import DataTable from '../components/DataTable.jsx'
import { FormModal } from '../components/Modal.jsx'
import { useToast } from '../components/Toast.jsx'
import { ErrorBanner, Field, Loading, PageHeader } from '../components/ui.jsx'
import { post, qs } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { INCOME_SOURCES, dateTime, fmt, termShort } from '../lib/format.js'
import { useApi } from '../lib/useApi.js'

// The badge says what the Show filter says; the colours are the loan badges'.
const STATUS = {
  new: ['pending', 'Waiting'],
  accepted: ['approved', 'Accepted'],
  declined: ['rejected', 'Declined'],
}

/**
 * Loans asked for online: from the public Apply page (new clients) or the portal
 * (existing borrowers). Accepting makes the applicant a borrower and opens the
 * New loan form with their figures; the loan is created, scored and approved there
 * as any other. Declining records why.
 */
export default function OnlineApplications() {
  const { can } = useAuth()
  const navigate = useNavigate()
  const { toast, toastError } = useToast()
  const [status, setStatus] = useState('new')
  const [declining, setDeclining] = useState(null)
  const [busy, setBusy] = useState(false)
  const { data, error, loading, reload } = useApi(`/api/online-applications${qs({ status })}`)
  // A term counts instalments, so it reads in the product's own weeks, fortnights
  // or months. Inactive products too: an application may outlive its product.
  const products = useApi('/api/products?include_inactive=true')
  const frequencyOf = (productId) =>
    (products.data || []).find((p) => p.id === productId)?.repayment_frequency
  const mayAccept = can('borrowers') && can('loans')

  async function accept(row) {
    setBusy(true)
    try {
      const result = await post(`/api/online-applications/${row.id}/accept`)
      toast(
        result.created_borrower
          ? `${row.first_name} ${row.last_name} is now borrower ${result.borrower_no}. Check the loan, then submit it.`
          : `Matched existing borrower ${result.borrower_no}. Check the loan, then submit it.`,
      )
      navigate(
        `/loans/new${qs({
          borrower: result.borrower_id,
          product: result.product_id,
          principal: result.principal,
          term: result.term_months,
          purpose: result.purpose,
        })}`,
      )
    } catch (err) {
      toastError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Online applications"
        meta="Loans asked for on the public Apply page or in the borrower portal. Call the applicant, then accept or decline."
      >
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Show">
          <option value="new">Waiting</option>
          <option value="accepted">Accepted</option>
          <option value="declined">Declined</option>
          <option value="">All</option>
        </select>
        <a className="btn" href="/apply" target="_blank" rel="noreferrer">
          Open the Apply page
        </a>
      </PageHeader>
      <ErrorBanner error={error} onRetry={reload} />
      {loading && !data ? (
        <Loading what="Loading applications" />
      ) : (
        <DataTable
          caption="Online applications"
          rows={data || []}
          empty={status === 'new' ? 'No applications waiting.' : 'None.'}
          columns={[
            { key: 'when', header: 'Applied', render: (r) => dateTime(r.created_at) },
            {
              key: 'who',
              header: 'Applicant',
              render: (r) => (
                <>
                  <strong>
                    {r.first_name} {r.last_name}
                  </strong>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {r.national_id} · {r.phone}
                    {r.borrower_no ? ` · ${r.borrower_no}` : ' · new client'}
                  </div>
                </>
              ),
            },
            { key: 'from', header: 'From', render: (r) => (r.source === 'portal' ? 'Portal' : 'Apply page') },
            { key: 'product', header: 'Loan', render: (r) => r.product_name },
            { key: 'amount', header: 'Amount', num: true, render: (r) => fmt(r.amount) },
            {
              key: 'term',
              header: 'Term',
              num: true,
              render: (r) => termShort(r.term_months, frequencyOf(r.product_id)),
            },
            {
              key: 'salary',
              header: 'Net income',
              num: true,
              render: (r) => (r.net_salary ? fmt(r.net_salary) : '-'),
            },
            {
              key: 'employer',
              header: 'Earns from',
              render: (r) =>
                r.income_source && r.income_source !== 'employed'
                  ? `${r.business_name || '-'} (${INCOME_SOURCES[r.income_source] || r.income_source})`
                  : r.employer || '-',
            },
            {
              key: 'status',
              header: 'Status',
              render: (r) => {
                const [tone, label] = STATUS[r.status] || ['pending', r.status]
                return (
                  <>
                    <span className={`badge ${tone}`}>{label}</span>
                    {r.outcome ? <div className="muted" style={{ fontSize: 12 }}>{r.outcome}</div> : null}
                  </>
                )
              },
            },
            {
              key: 'act',
              header: '',
              render: (r) =>
                r.status === 'new' && mayAccept ? (
                  <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
                    <button type="button" className="btn small primary" disabled={busy} onClick={() => accept(r)}>
                      Accept
                    </button>
                    <button type="button" className="btn small" disabled={busy} onClick={() => setDeclining(r)}>
                      Decline
                    </button>
                  </div>
                ) : null,
            },
          ]}
        />
      )}

      {declining ? (
        <FormModal
          title={`Decline ${declining.first_name} ${declining.last_name}'s application`}
          busy={busy}
          submitLabel="Decline"
          onClose={() => setDeclining(null)}
          onSubmit={async (form) => {
            setBusy(true)
            try {
              await post(`/api/online-applications/${declining.id}/decline`, { reason: form.reason })
              toast('Application declined')
              setDeclining(null)
              reload()
            } catch (err) {
              toastError(err)
            } finally {
              setBusy(false)
            }
          }}
        >
          <Field as="textarea" label="Why" name="reason" rows={3} required />
        </FormModal>
      ) : null}
    </>
  )
}
