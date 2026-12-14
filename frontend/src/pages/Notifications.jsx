import { useState } from 'react'
import { Link } from 'react-router-dom'

import DataTable from '../components/DataTable.jsx'
import { useToast } from '../components/Toast.jsx'
import { ExportButtons, Badge, ErrorBanner, Loading, PageHeader, Pager } from '../components/ui.jsx'
import { post, qs } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { dateTime, humanise, plural } from '../lib/format.js'
import { useApi, useDebounced } from '../lib/useApi.js'

const STATUSES = ['queued', 'sent', 'cancelled', 'failed']
const CHANNELS = { sms: 'SMS', whatsapp: 'WhatsApp', email: 'Email' }
const KINDS = ['reminder', 'arrears', 'receipt', 'welcome', 'bulk', 'signing_code', 'portal_code']

/** Who carries a channel, in place of the gateway's code name for it ("http", "smtp"). */
const PROVIDER = { http: 'SMS provider', twilio: 'Twilio', meta: 'Meta', smtp: 'SMTP' }

/** "via Twilio", or why a channel sends nothing, for the banner. */
const route = (backend, live) =>
  live ? `via ${PROVIDER[backend] || backend}` : backend === 'off' ? 'switched off' : 'logged only (not sent)'

/**
 * The borrower messaging outbox: generated here, delivered through the configured
 * gateway. The banner says which gateway, because "is this actually going
 * anywhere?" is the first thing anyone asks about an outbox — and for most of this
 * system's life the answer was no.
 */
export default function Notifications() {
  const { can } = useAuth()
  const { toast, toastError } = useToast()
  const [status, setStatus] = useState('queued')
  const [kind, setKind] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState([])
  const [busy, setBusy] = useState(false)
  const debounced = useDebounced(search)

  const path = `/api/notifications${qs({ status, kind, q: debounced, page, page_size: 25 })}`
  const { data, error, loading, reload } = useApi(path)
  const gateway = useApi('/api/notifications/gateway')
  const mayAct = can('messages')
  const g = gateway.data
  const delivers = g?.sms_delivers || g?.email_delivers || g?.whatsapp_delivers
  const filtered = Boolean(kind || debounced)

  const rows = data?.results || []
  const allSelected = rows.length > 0 && selected.length === rows.length

  async function run(promise, message) {
    setBusy(true)
    try {
      const result = await promise
      toast(message(result))
      setSelected([])
      reload()
    } catch (err) {
      toastError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Outbox"
        meta="Every message to a borrower, by SMS, WhatsApp or email: waiting, sent, delivered or failed."
      >
        {mayAct ? (
          <>
            <button
              type="button"
              className="btn"
              disabled={busy}
              title="Add the instalment reminders, arrears notices and promise-to-pay reminders now due across the active book. Nothing goes until it is sent."
              onClick={() =>
                run(post('/api/notifications/generate'), (r) => {
                  const made = `Queued ${plural(r.reminders_queued, 'reminder')} and ${plural(r.arrears_notices_queued, 'arrears notice')}`
                  return r.promise_reminders_queued
                    ? `${made}, plus ${plural(r.promise_reminders_queued, 'promise-to-pay reminder')}`
                    : made
                })
              }
            >
              Queue reminders
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              title={
                delivers
                  ? 'Hand each message to the gateway'
                  : 'Messages are only being logged, not sent: nothing will reach a borrower'
              }
              onClick={() =>
                run(
                  post('/api/notifications/send', selected.length ? { ids: selected } : {}),
                  (r) => {
                    const parts = [`${r.sent} sent`]
                    if (r.retrying) parts.push(`${r.retrying} will be retried`)
                    if (r.failed) parts.push(`${r.failed} failed`)
                    if (r.fell_back_to_sms) parts.push(`${r.fell_back_to_sms} resent by SMS`)
                    return parts.join(', ')
                  },
                )
              }
            >
              {selected.length ? `Send ${selected.length} selected` : 'Send all due'}
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy || selected.length === 0}
              onClick={() =>
                run(
                  post('/api/notifications/cancel', { ids: selected }),
                  (r) => `Cancelled ${plural(r.cancelled, 'message')}`,
                )
              }
            >
              Cancel selected
            </button>
          </>
        ) : null}
        <ExportButtons path={path} name={'notifications'} />
      </PageHeader>

      {/* Amber, not red, when nothing delivers: a channel still to set up is not a
          failure. Failed messages say so on their own rows. */}
      {g ? (
        <div className={delivers ? 'hint' : 'banner warn'} role={delivers ? undefined : 'status'}>
          {delivers ? (
            <>
              <strong>Delivering for real. </strong>
              SMS {route(g.sms_backend, g.sms_delivers)}, WhatsApp{' '}
              {route(g.whatsapp_backend, g.whatsapp_delivers)}, email{' '}
              {route(g.email_backend, g.email_delivers)}. A message that fails is retried on the
              next run, up to {g.max_attempts} attempts, then marked failed; a WhatsApp message
              that cannot be delivered is resent by SMS.
              {g.test_recipient ? (
                <>
                  {' '}
                  Test mode is on, so each one goes to <strong>{g.test_recipient}</strong>
                  {g.test_email ? ` (email to ${g.test_email})` : ''} instead of the borrower.
                </>
              ) : null}
            </>
          ) : (
            <>
              <strong>Nothing is being delivered. </strong>
              Messages are only being logged, not sent.{' '}
              <Link to="/communications/channels">Set up a channel on the Channels tab</Link>.
              Meanwhile the <strong>WhatsApp</strong> button on each loan opens WhatsApp with the
              message typed in.
            </>
          )}
        </div>
      ) : null}

      <div className="row" style={{ marginBottom: 12 }}>
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value)
            setPage(1)
          }}
          aria-label="Filter by status"
        >
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {humanise(s)}
            </option>
          ))}
        </select>
        <select
          value={kind}
          onChange={(e) => {
            setKind(e.target.value)
            setPage(1)
          }}
          aria-label="Filter by kind"
        >
          <option value="">All kinds</option>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {humanise(k)}
            </option>
          ))}
        </select>
        <input
          type="search"
          placeholder="Search recipient or message"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value)
            setPage(1)
          }}
          aria-label="Search messages"
          style={{ minWidth: 240 }}
        />
      </div>

      <ErrorBanner error={error} onRetry={reload} />
      {loading && !data ? (
        <Loading what="Loading messages" />
      ) : (
        <>
          <Pager meta={data} onPage={setPage} noun="messages" />
          <DataTable
            caption="Message outbox"
            rows={rows}
            empty={
              filtered || (status && status !== 'queued')
                ? 'No messages match these filters'
                : status === 'queued'
                  ? 'Nothing waiting to send. Queue reminders adds what is now due across the active book.'
                  : 'No messages yet'
            }
            columns={[
              ...(mayAct
                ? [
                    {
                      key: 'select',
                      header: (
                        <input
                          type="checkbox"
                          checked={allSelected}
                          aria-label="Select all on this page"
                          onChange={(e) =>
                            setSelected(e.target.checked ? rows.map((r) => r.id) : [])
                          }
                        />
                      ),
                      render: (r) => (
                        <input
                          type="checkbox"
                          checked={selected.includes(r.id)}
                          aria-label={`Select message ${r.id}`}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) =>
                            setSelected((current) =>
                              e.target.checked
                                ? [...current, r.id]
                                : current.filter((id) => id !== r.id),
                            )
                          }
                        />
                      ),
                    },
                  ]
                : []),
              { key: 'scheduled', header: 'Scheduled', render: (r) => r.scheduled_for },
              { key: 'kind', header: 'Kind', render: (r) => humanise(r.kind) },
              {
                key: 'channel',
                header: 'Channel',
                render: (r) => (
                  <>
                    <div>{CHANNELS[r.channel] || r.channel}</div>
                    {r.fallback_of_id ? <small className="muted">in place of WhatsApp</small> : null}
                  </>
                ),
              },
              // Status straight after the channel, and second facts under the first,
              // so the columns a reader looks for fit a laptop screen without scrolling.
              {
                key: 'status',
                header: 'Status',
                render: (r) => (
                  <>
                    <Badge value={r.status} />
                    {r.status === 'queued' && r.attempts > 0 ? (
                      <div>
                        <small className="muted" title={r.error || ''}>
                          retrying, {plural(r.attempts, 'attempt')}
                        </small>
                      </div>
                    ) : null}
                  </>
                ),
              },
              {
                key: 'to',
                header: 'To',
                render: (r) =>
                  r.borrower_name ? (
                    <>
                      <div>{r.borrower_name}</div>
                      <small className="muted">{r.to_address}</small>
                    </>
                  ) : (
                    r.to_address
                  ),
              },
              { key: 'loan', header: 'Loan', render: (r) => r.loan_no || '-' },
              {
                key: 'body',
                header: 'Message',
                wrap: true,
                // Three lines at most; the whole text is on hover.
                render: (r) => (
                  <span
                    title={r.body}
                    style={{
                      display: '-webkit-box',
                      WebkitLineClamp: 3,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                      maxWidth: 260,
                    }}
                  >
                    {r.body}
                  </span>
                ),
              },
              {
                key: 'sent',
                header: 'Sent',
                render: (r) =>
                  r.sent_at ? (
                    <>
                      <div>{dateTime(r.sent_at)}</div>
                      <small className="muted">
                        {[
                          r.provider === 'by hand'
                            ? 'by hand'
                            : r.provider
                              ? `via ${PROVIDER[r.provider] || r.provider}`
                              : '',
                          r.test_redirect ? `test, to ${r.test_redirect}` : '',
                          r.delivery_status ? humanise(r.delivery_status) : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </>
                  ) : (
                    '-'
                  ),
              },
              {
                key: 'error',
                header: 'Last error',
                render: (r) =>
                  r.error ? (
                    <span className="tag-danger" title={r.error}
                          style={{ display: 'inline-block', maxWidth: 220, overflow: 'hidden',
                                   textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {r.error}
                    </span>
                  ) : (
                    ''
                  ),
              },
            ]}
          />
        </>
      )}

      {gateway.data?.whatsapp_template_guide?.length ? (
        <details className="card" style={{ marginTop: 16 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
            WhatsApp templates: what to submit for approval
          </summary>
          <p className="muted" style={{ fontSize: 13 }}>
            WhatsApp only delivers a business's message to someone who has not written in the last
            24 hours if it is an approved template. Create one per message, category Utility, with
            the wording below: in Meta's WhatsApp Manager (Message templates) using the suggested
            name, then list the names in <code>META_WHATSAPP_TEMPLATES</code>; or in Twilio's Content
            Template Builder, then list the Content SIDs (HX…) in <code>TWILIO_WHATSAPP_TEMPLATES</code>.
            A message with no template goes as plain text and is resent by SMS if WhatsApp refuses it.
          </p>
          <DataTable
            caption="WhatsApp templates"
            rows={gateway.data.whatsapp_template_guide}
            rowKey={(r) => r.kind}
            columns={[
              { key: 'label', header: 'Message', render: (r) => r.label },
              { key: 'kind', header: 'Key', render: (r) => <code>{r.kind}</code> },
              { key: 'name', header: 'Suggested name', render: (r) => <code>{r.suggested_name}</code> },
              { key: 'text', header: 'Template wording', wrap: true, render: (r) => r.text },
              {
                key: 'sid',
                header: 'Set up',
                render: (r) =>
                  r.content_sid ? <span className="tag-ok">{r.content_sid}</span> : <span className="muted">not yet</span>,
              },
            ]}
          />
        </details>
      ) : null}
    </>
  )
}
