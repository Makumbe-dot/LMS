import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'

import DataTable from '../components/DataTable.jsx'
import LoanTable from '../components/LoanTable.jsx'
import Modal, { FormModal } from '../components/Modal.jsx'
import { useToast } from '../components/Toast.jsx'
import { ErrorBanner, Field, KeyValues, Loading, PageHeader } from '../components/ui.jsx'
import { del, get, post, postForm } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { INCOME_SOURCES, bytes, dateOnly, dateTime, humanise, money, plural } from '../lib/format.js'
import { useApi } from '../lib/useApi.js'

/**
 * What the credit bureau says about this borrower. Hidden behind a sentence when
 * no bureau is configured, so the button only appears when it would do something.
 */
function BureauCard({ borrowerId, mayEdit }) {
  const { toast, toastError } = useToast()
  const enquiries = useApi(`/api/borrowers/${borrowerId}/bureau`)
  const [running, setRunning] = useState(false)
  const data = enquiries.data

  async function runCheck() {
    setRunning(true)
    try {
      const row = await post(`/api/borrowers/${borrowerId}/bureau`)
      enquiries.reload()
      if (row.status === 'ok') toast('Bureau report received')
      else toastError(row.error || 'The bureau did not answer')
    } catch (err) {
      toastError(err)
    } finally {
      setRunning(false)
    }
  }

  if (!data) return null
  const latest = data.rows.find((r) => r.id === data.latest_id)
  const rows = data.rows || []

  return (
    <div className="card">
      <div className="row between" style={{ marginBottom: 12 }}>
        <h3 style={{ margin: 0 }}>Credit bureau</h3>
        {data.configured && mayEdit ? (
          <button type="button" className="btn small" onClick={runCheck} disabled={running}>
            {running ? 'Asking the bureau…' : 'Run bureau check'}
          </button>
        ) : null}
      </div>
      {!data.configured ? (
        <p className="muted" style={{ marginBottom: 0 }}>
          No credit bureau is connected, so the scorecard reads this book only. Ask your
          administrator to connect a credit bureau once the institution has a bureau contract.
        </p>
      ) : (
        <>
          {data.demo ? (
            <p className="banner warn">
              The bureau is in demo mode: reports are made up from the national ID and never leave
              this machine.
            </p>
          ) : null}
          {latest ? (
            <KeyValues
              items={[
                ['Report of', dateTime(latest.enquired_at)],
                ['Bureau score', latest.score === null ? '-' : `${latest.score} / ${latest.score_max}`],
                ['Accounts elsewhere', latest.open_accounts],
                [
                  'In arrears elsewhere',
                  latest.accounts_in_arrears ? (
                    <span className="tag-danger">
                      {latest.accounts_in_arrears} (worst {plural(latest.worst_days_in_arrears, 'day')})
                    </span>
                  ) : (
                    <span className="tag-ok">None</span>
                  ),
                ],
                [
                  'Defaults on record',
                  latest.defaults ? <span className="tag-danger">{latest.defaults}</span> : 'None',
                ],
                ['Owed to other lenders', money(latest.total_exposure)],
                ['Reference', latest.reference || '-'],
              ]}
            />
          ) : (
            <p className="muted">
              No report inside the last {plural(data.valid_days, 'day')}. The scorecard will use one
              once it is run.
            </p>
          )}
          {rows.length > 1 || (rows.length === 1 && !latest) ? (
            <DataTable
              caption="Earlier enquiries"
              rows={rows}
              columns={[
                { key: 'when', header: 'When', render: (r) => dateTime(r.enquired_at) },
                { key: 'status', header: 'Status', render: (r) => humanise(r.status) },
                {
                  key: 'score',
                  header: 'Score',
                  num: true,
                  render: (r) => (r.score === null ? '-' : `${r.score}/${r.score_max}`),
                },
                { key: 'summary', header: 'Summary', render: (r) => r.summary || r.error || '-' },
                { key: 'by', header: 'By', render: (r) => r.enquired_by_name || '-' },
              ]}
            />
          ) : null}
        </>
      )}
    </div>
  )
}

const DOC_TYPES = [
  ['id', 'Identity document'],
  ['payslip', 'Payslip'],
  ['contract', 'Employment contract'],
  ['bank_statement', 'Bank statement'],
  ['agreement', 'Signed loan agreement'],
  ['other', 'Other'],
]
const DOC_LABEL = Object.fromEntries(DOC_TYPES)

// Stored as a letter; anything else (an import, an older record) is shown as typed.
const GENDER = { M: 'Male', F: 'Female' }

/**
 * Delete a borrower captured in error or as a test (administrators only). Asks
 * the server first: while the borrower still has loans, or savings money has
 * moved, it says why not instead of offering the button.
 */
function DeleteBorrowerModal({ borrower, onClose, onDeleted }) {
  const { toastError } = useToast()
  const [check, setCheck] = useState(null)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const name = `${borrower.first_name} ${borrower.last_name}`

  useEffect(() => {
    get(`/api/borrowers/${borrower.id}/delete`).then(setCheck).catch((err) => {
      toastError(err)
      onClose()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [borrower.id])

  async function submit(values) {
    setBusy(true)
    try {
      await post(`/api/borrowers/${borrower.id}/delete`, { reason: values.reason, confirm: typed })
      onDeleted()
    } catch (err) {
      toastError(err)
      setBusy(false)
    }
  }

  if (!check) {
    return (
      <Modal title={`Delete ${name}`} onClose={onClose}>
        <Loading what="Checking whether the borrower can be deleted" />
      </Modal>
    )
  }
  if (!check.can_delete) {
    return (
      <Modal title={`${name} cannot be deleted`} onClose={onClose}>
        <ul>
          {check.blockers.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
        <div className="row" style={{ marginTop: 8 }}>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      </Modal>
    )
  }
  return (
    <FormModal
      title={`Delete ${name}`}
      submitLabel="Delete borrower"
      busy={busy}
      submitDisabled={typed.trim().toUpperCase() !== borrower.borrower_no.toUpperCase()}
      onClose={onClose}
      onSubmit={submit}
    >
      <p>
        This removes <strong>{name}</strong> completely: their details, documents, guarantors,
        screening results and portal access. Use it only for a borrower entered by mistake or as a
        test. It cannot be undone; the audit log keeps a note that they existed.
      </p>
      <Field as="textarea" label="Reason" name="reason" rows={2} required />
      <Field
        label={`Type ${borrower.borrower_no} to confirm`}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        autoComplete="off"
      />
    </FormModal>
  )
}

export default function BorrowerDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { can } = useAuth()
  const { toast, toastError } = useToast()
  const borrower = useApi(`/api/borrowers/${id}`)
  const [deleting, setDeleting] = useState(false)
  const loans = useApi(`/api/borrowers/${id}/loans`)
  const [adding, setAdding] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)

  const b = borrower.data
  const employed = !b?.income_source || b.income_source === 'employed'
  const mayEdit = can('borrowers')

  async function addGuarantor(values) {
    setBusy(true)
    try {
      await post(`/api/borrowers/${id}/guarantors`, values)
      setAdding(false)
      borrower.reload()
      toast('Guarantor added')
    } catch (err) {
      toastError(err)
    } finally {
      setBusy(false)
    }
  }

  async function uploadDocument(values) {
    const input = document.getElementById('doc-file')
    if (!input?.files?.[0]) {
      toastError('Choose a file first')
      return
    }
    const form = new FormData()
    form.append('file', input.files[0])
    form.append('doc_type', values.doc_type || 'other')
    if (values.note) form.append('note', values.note)
    setBusy(true)
    try {
      await postForm(`/api/borrowers/${id}/documents`, form)
      setUploading(false)
      borrower.reload()
      toast('Document uploaded')
    } catch (err) {
      toastError(err)
    } finally {
      setBusy(false)
    }
  }

  async function removeDocument(document) {
    if (!window.confirm(`Delete ${document.original_name}?`)) return
    try {
      await del(`/api/borrowers/${id}/documents/${document.id}`)
      borrower.reload()
      toast('Document deleted')
    } catch (err) {
      toastError(err)
    }
  }

  async function removeGuarantor(guarantor) {
    if (!window.confirm(`Remove ${guarantor.full_name} as guarantor?`)) return
    try {
      await del(`/api/borrowers/${id}/guarantors/${guarantor.id}`)
      borrower.reload()
      toast('Guarantor removed')
    } catch (err) {
      toastError(err)
    }
  }

  if (borrower.loading && !b) return <Loading what="Loading borrower" />
  if (borrower.error) return <ErrorBanner error={borrower.error} onRetry={borrower.reload} />
  if (!b) return null

  return (
    <>
      <PageHeader title={`${b.first_name} ${b.last_name}`} meta={b.borrower_no}>
        {mayEdit ? (
          <>
            <Link className="btn" to={`/borrowers/${id}/edit`}>
              Edit
            </Link>
            {/* The server refuses a loan to a blacklisted borrower; the button
                would only lead to that refusal. */}
            {b.is_blacklisted ? null : (
              <Link className="btn primary" to={`/loans/new?borrower=${b.id}`}>
                New loan
              </Link>
            )}
          </>
        ) : null}
        {can('admin') ? (
          <button type="button" className="btn danger" onClick={() => setDeleting(true)}>
            Delete borrower
          </button>
        ) : null}
      </PageHeader>

      {deleting ? (
        <DeleteBorrowerModal
          borrower={b}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            toast(`${b.first_name} ${b.last_name} deleted`)
            navigate('/borrowers')
          }}
        />
      ) : null}

      {b.is_blacklisted ? (
        <div className="banner" role="status">
          <strong>This borrower is blacklisted. </strong>
          No new loan can be made to them
          {mayEdit ? '. If that is wrong, clear the flag under Edit.' : '.'}
        </div>
      ) : null}

      <div className="grid cols-2">
        <div className="card">
          <h3>Profile</h3>
          <KeyValues
            items={[
              ['National ID', b.national_id],
              ['Phone', b.phone],
              ['Messages by', { whatsapp: 'WhatsApp', email: 'Email' }[b.preferred_channel] || 'SMS'],
              ['Politically exposed', b.is_pep ? 'Yes: enhanced due diligence' : 'No'],
              ['Paid out to', [b.bank_name, b.bank_account_no].filter(Boolean).join(' · ') || `Mobile money ${b.mobile_wallet || b.phone}`],
              ['Email', b.email || '-'],
              ['Date of birth', b.date_of_birth || '-'],
              ['Gender', GENDER[b.gender] || b.gender || '-'],
              ['Address', b.address || '-'],
              [
                'KYC',
                b.kyc_verified ? (
                  <span className="tag-ok">Verified</span>
                ) : (
                  <span className="tag-warn">Pending</span>
                ),
              ],
              [
                'Standing',
                b.is_blacklisted ? (
                  <span className="tag-danger">Blacklisted</span>
                ) : (
                  'Good standing'
                ),
              ],
              ['Registered', dateOnly(b.created_at)],
              ['Notes', b.notes || '-'],
            ]}
          />
        </div>
        <div className="card">
          <h3>{employed ? 'Employment and exposure' : 'Business and exposure'}</h3>
          <KeyValues
            items={[
              ...(employed
                ? [
                    ['Employer', b.employer || '-'],
                    ['Employee no.', b.employee_no || '-'],
                    ['Job title', b.job_title || '-'],
                  ]
                : [
                    ['Earns a living from', INCOME_SOURCES[b.income_source] || b.income_source],
                    ['Business', b.business_name || '-'],
                    ['Sector', b.business_sector || '-'],
                    ['Registration no.', b.business_registration_no || '-'],
                    ['Trading', b.trading_since ? `${b.years_trading} years, since ${dateOnly(b.trading_since)}` : '-'],
                    ['Operates at', b.business_address || '-'],
                  ]),
              ['Branch', b.branch_name || 'Not assigned'],
              ...(employed || !(Number(b.monthly_sales) > 0)
                ? []
                : [
                    [
                      'Cash flow a month',
                      <span key="cf">
                        Sales {money(b.monthly_sales, b.income_currency || undefined)} − stock {money(b.monthly_cost_of_sales, b.income_currency || undefined)} − costs{' '}
                        {money(b.monthly_expenses, b.income_currency || undefined)} − other lenders {money(b.monthly_other_repayments, b.income_currency || undefined)}
                      </span>,
                    ],
                  ]),
              [employed ? 'Net salary' : 'Net monthly income', money(b.net_salary, b.income_currency || undefined)],
              [employed ? 'Payday' : 'Pays on', `Day ${b.payday} of the month`],
              ['Active loans', b.active_loans],
              ['Total outstanding', <strong key="o">{money(b.total_outstanding)}</strong>],
            ]}
          />
        </div>
      </div>

      <div className="card">
        <div className="row between" style={{ marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Guarantors</h3>
          {mayEdit ? (
            <button type="button" className="btn small" onClick={() => setAdding(true)}>
              Add guarantor
            </button>
          ) : null}
        </div>
        <DataTable
          caption="Guarantors"
          rows={b.guarantors}
          empty="No guarantors recorded"
          columns={[
            { key: 'name', header: 'Name', render: (g) => g.full_name },
            { key: 'nid', header: 'National ID', render: (g) => g.national_id },
            { key: 'phone', header: 'Phone', render: (g) => g.phone },
            {
              key: 'rel',
              header: 'Relationship',
              render: (g) => g.relationship_to_borrower || '-',
            },
            { key: 'employer', header: 'Employer', render: (g) => g.employer || '-' },
            {
              key: 'actions',
              header: '',
              render: (g) =>
                mayEdit ? (
                  <button
                    type="button"
                    className="btn small"
                    onClick={(event) => {
                      event.stopPropagation()
                      removeGuarantor(g)
                    }}
                  >
                    Remove
                  </button>
                ) : null,
            },
          ]}
        />
      </div>

      <div className="card">
        <div className="row between" style={{ marginBottom: 12 }}>
          <h3 style={{ margin: 0 }}>Documents</h3>
          {mayEdit ? (
            <button type="button" className="btn small" onClick={() => setUploading(true)}>
              Upload document
            </button>
          ) : null}
        </div>
        {(b.documents || []).length === 0 ? (
          <p className="muted" style={{ marginBottom: 0 }}>
            No KYC paperwork on file. Identity documents and {employed ? 'payslips' : 'proof of the business (bank or mobile-money statements, licence, records)'} belong here.
          </p>
        ) : (
          (b.documents || []).map((document) => (
            <div className="file-row" key={document.id}>
              <div>
                <strong>{document.original_name}</strong>
                <div className="file-meta">
                  {DOC_LABEL[document.doc_type] || humanise(document.doc_type)} ·{' '}
                  {bytes(document.size_bytes)} ·{' '}
                  {dateOnly(document.uploaded_at)}
                  {document.uploaded_by_name ? ` · ${document.uploaded_by_name}` : ''}
                  {document.note ? ` · ${document.note}` : ''}
                </div>
              </div>
              <div className="row">
                <a className="btn small" href={document.download_url}>
                  Download
                </a>
                {mayEdit ? (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => removeDocument(document)}
                  >
                    Delete
                  </button>
                ) : null}
              </div>
            </div>
          ))
        )}
      </div>

      <BureauCard borrowerId={id} mayEdit={mayEdit} />

      <div className="card">
        <h3>Loans</h3>
        {loans.loading && !loans.data ? (
          <Loading what="Loading loans" />
        ) : (
          <LoanTable loans={loans.data || []} empty="This borrower has no loans yet" />
        )}
      </div>

      {adding ? (
        <FormModal
          title="Add guarantor"
          onClose={() => setAdding(false)}
          onSubmit={addGuarantor}
          submitLabel="Add guarantor"
          busy={busy}
        >
          <div className="grid cols-2">
            <Field label="Full name" name="full_name" required />
            <Field label="National ID" name="national_id" required />
            <Field label="Phone" name="phone" required />
            <Field label="Relationship" name="relationship_to_borrower" />
            <Field label="Employer" name="employer" />
            <Field label="Address" name="address" />
          </div>
        </FormModal>
      ) : null}

      {uploading ? (
        <FormModal
          title="Upload a document"
          submitLabel="Upload"
          busy={busy}
          onClose={() => setUploading(false)}
          onSubmit={uploadDocument}
        >
          <label className="field">
            <span className="label-text">File</span>
            <input
              id="doc-file"
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp,.tif,.tiff,.doc,.docx"
              required
            />
            <span className="hint">PDF, image or Word document, up to 10 MB</span>
          </label>
          <div className="grid cols-2">
            <Field as="select" label="Type" name="doc_type" defaultValue="id">
              {DOC_TYPES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Field>
            <Field label="Note" name="note" />
          </div>
        </FormModal>
      ) : null}
    </>
  )
}
