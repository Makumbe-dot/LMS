import { Fragment, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import DataTable from '../components/DataTable.jsx'
import Icon from '../components/Icons.jsx'
import SignaturePanel from '../components/SignaturePanel.jsx'
import Modal, { FormModal } from '../components/Modal.jsx'
import Scorecard from '../components/Scorecard.jsx'
import { useToast } from '../components/Toast.jsx'
import {
  Badge,
  Check,
  ErrorBanner,
  ExportButtons,
  Field,
  KeyValues,
  Loading,
  PageHeader,
} from '../components/ui.jsx'
import { del, get, openHtml, patch, post, put, qs } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { currencyOf } from '../lib/currency.js'
import {
  dateOnly,
  dateTime,
  fmt,
  frequencyLabel,
  humanise,
  money,
  num,
  pct,
  plural,
  rateMethodLabel,
  termUnit,
  today,
} from '../lib/format.js'
import { PeriodNotice, useMinPostingDate } from '../lib/periods.jsx'
import { productCurrency, productSummary } from '../lib/products.js'
import { useApi } from '../lib/useApi.js'

/** 6, "monthly" -> "6 months"; 1, "weekly" -> "1 week". */
function termText(term, frequency) {
  const unit = termUnit(frequency)
  return plural(term, unit.replace(/s$/, ''), unit)
}

/**
 * The loan's rarer and riskier actions behind one button, so the everyday ones
 * keep to a single row. The usual menu button: Enter, Space or the down arrow
 * opens it on the first item (the up arrow on the last), the arrows, Home and
 * End move between items, Escape closes it and hands focus back to the button,
 * and Tab or a click elsewhere closes it.
 *
 * items: [{ label, onSelect, danger?, disabled? }]. A danger item is set off by
 * a rule and drawn in red; list it last.
 */
function ActionMenu({ label, items }) {
  const [open, setOpen] = useState(false)
  const [startAt, setStartAt] = useState('first')
  // The list hangs from the button's right edge, unless that would push it off
  // the left of a phone screen, where the button can wrap to the start of a row.
  const [alignLeft, setAlignLeft] = useState(false)
  const wrap = useRef(null)
  const button = useRef(null)
  const list = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const found = list.current?.querySelectorAll('[role="menuitem"]:not(:disabled)') || []
    const target = startAt === 'last' ? found[found.length - 1] : found[0]
    target?.focus()
    const onDown = (event) => {
      if (wrap.current && !wrap.current.contains(event.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open, startAt])

  function show(from) {
    const rect = button.current?.getBoundingClientRect()
    setAlignLeft(Boolean(rect) && rect.right < 240)
    setStartAt(from)
    setOpen(true)
  }

  function hide() {
    setOpen(false)
    button.current?.focus()
  }

  function onMenuKey(event) {
    const found = [...list.current.querySelectorAll('[role="menuitem"]:not(:disabled)')]
    const at = found.indexOf(document.activeElement)
    const go = (index) => {
      event.preventDefault()
      found[(index + found.length) % found.length]?.focus()
    }
    if (event.key === 'ArrowDown') go(at + 1)
    else if (event.key === 'ArrowUp') go(at - 1)
    else if (event.key === 'Home') go(0)
    else if (event.key === 'End') go(found.length - 1)
    else if (event.key === 'Escape') {
      event.preventDefault()
      hide()
    } else if (event.key === 'Tab') setOpen(false)
  }

  return (
    <div ref={wrap} style={{ position: 'relative' }}>
      <button
        ref={button}
        type="button"
        className="btn"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : show('first'))}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            show(event.key === 'ArrowUp' ? 'last' : 'first')
          }
        }}
      >
        {label} <span aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div
          ref={list}
          className="menu-pop"
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKey}
          style={alignLeft ? { left: 0, right: 'auto', transformOrigin: 'top left' } : undefined}
        >
          {items.map((item, index) => (
            <Fragment key={item.label}>
              {item.danger && index > 0 && !items[index - 1].danger ? (
                <div
                  role="separator"
                  style={{ height: 1, margin: '4px 0', background: 'var(--border)' }}
                />
              ) : null}
              <button
                type="button"
                role="menuitem"
                className="menu-item"
                disabled={item.disabled}
                style={{
                  ...(item.danger ? { color: 'var(--danger)', fontWeight: 600 } : null),
                  ...(item.disabled ? { opacity: 0.5, cursor: 'not-allowed' } : null),
                }}
                onClick={() => {
                  hide()
                  item.onSelect()
                }}
              >
                {item.label}
              </button>
            </Fragment>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/**
 * Top-up: a new loan that settles this one out of its own proceeds. The quote
 * is refreshed as the amount and term change, because the borrower only ever
 * cares about one number - what actually reaches them.
 */
function TopUpModal({ loanId, loan, busy, onClose, onApply }) {
  const listing = useApi('/api/products')
  // Only products in this loan's currency: the new loan settles this one out of
  // its proceeds figure for figure, and the server refuses any other.
  const products = {
    ...listing,
    data: listing.data?.filter((p) => productCurrency(p) === currencyOf(loan.currency)),
  }
  const [form, setForm] = useState({
    product_id: '',
    principal: '',
    term_months: String(loan.term_months),
    purpose: '',
  })
  const [quote, setQuote] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (products.data?.length && !form.product_id) {
      const same = products.data.find((p) => p.id === loan.product_id)
      setForm((f) => ({ ...f, product_id: String((same || products.data[0]).id) }))
    }
  }, [products.data, form.product_id, loan.product_id])

  const set = (key) => (event) => {
    setForm((f) => ({ ...f, [key]: event.target.value }))
    setQuote(null)
    setError('')
  }
  const product = products.data?.find((p) => String(p.id) === String(form.product_id))
  // The new loan is in its product's currency; the settlement, in this loan's.
  const newCode = quote?.quote?.currency || productCurrency(product)
  const nmoney = (value) => money(value, newCode)
  const omoney = (value) => money(value, loan.currency)

  async function preview() {
    setError('')
    if (!form.product_id || !form.principal || !form.term_months) {
      setError('Choose a product, then enter an amount and a term.')
      return
    }
    try {
      setQuote(
        await post(`/api/loans/${loanId}/top-up-quote`, {
          product_id: Number(form.product_id),
          principal: form.principal,
          term_months: Number(form.term_months),
        }),
      )
    } catch (err) {
      setQuote(null)
      setError(err.message)
    }
  }

  return (
    <Modal title={`Top up ${loan.loan_no}`} onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>
        A top-up is a new loan that settles this one out of its own proceeds. Nothing happens to{' '}
        {loan.loan_no} until the new loan is disbursed, so an application that is never approved
        leaves the borrower where they are.
      </p>

      {products.data && !products.data.length ? (
        <p className="banner warn">
          No product lends in {currencyOf(loan.currency)}, so this loan cannot be topped up.
        </p>
      ) : null}
      <Field as="select" label="Product" value={form.product_id} onChange={set('product_id')}>
        {(products.data || []).map((p) => (
          <option key={p.id} value={p.id}>
            {productSummary(p)}
          </option>
        ))}
      </Field>
      <div className="grid cols-2">
        <Field
          label={`New principal (${productCurrency(product)})`}
          type="number"
          step="0.01"
          min="1"
          value={form.principal}
          onChange={set('principal')}
          required
        />
        <Field
          label={`New term (${termUnit(product?.repayment_frequency)})`}
          type="number"
          min="1"
          value={form.term_months}
          onChange={set('term_months')}
          required
        />
      </div>
      <Field label="Purpose" value={form.purpose} onChange={set('purpose')} />

      {error ? <p className="error">{error}</p> : null}

      {quote ? (
        <div className="card" style={{ marginTop: 4 }}>
          <KeyValues
            items={[
              ['New principal', nmoney(quote.new_principal)],
              [
                `${frequencyLabel(product?.repayment_frequency)} instalment`,
                <strong key="i">{nmoney(quote.new_instalment)}</strong>,
              ],
              ['Fees and charges', `−${nmoney(quote.fees)}`],
              ['Net advanced', nmoney(quote.net_disbursed)],
              [
                `Settles ${quote.existing_loan_no}`,
                <span key="s" className="tag-warn">
                  −{omoney(quote.settlement_amount)}
                </span>,
              ],
              [
                'Interest rebated on the old loan',
                <span key="r" className="tag-ok">
                  {omoney(quote.interest_rebate)}
                </span>,
              ],
              [
                'Cash to the borrower',
                <strong key="c" style={{ fontSize: 16 }}>
                  {nmoney(quote.cash_to_borrower)}
                </strong>,
              ],
            ]}
          />
        </div>
      ) : null}

      <div className="row" style={{ marginTop: 12 }}>
        <button type="button" className="btn" onClick={preview}>
          Preview
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={busy || !quote || !quote.sufficient}
          onClick={() =>
            onApply({
              product_id: Number(form.product_id),
              principal: form.principal,
              term_months: Number(form.term_months),
              purpose: form.purpose || null,
            })
          }
        >
          {busy ? 'Submitting…' : 'Submit the application'}
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Modal>
  )
}

/** Pick which of the borrower's guarantors stand behind this loan. */
function GuarantorsModal({ loan, busy, onClose, onSave }) {
  const borrower = useApi(`/api/borrowers/${loan.borrower_id}`)
  const linked = new Set((loan.guarantors || []).map((g) => g.id))
  const held = borrower.data?.guarantors || []

  return (
    <FormModal
      title={`Guarantors of ${loan.loan_no}`}
      submitLabel="Save guarantors"
      busy={busy}
      submitDisabled={borrower.loading}
      onClose={onClose}
      onSubmit={(values) =>
        onSave(held.filter((g) => values[`guarantor_${g.id}`]).map((g) => g.id))
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>
        Tick the guarantors who have agreed to stand behind this loan. Only they are printed on its
        agreement. To add someone new, add them to the borrower first.
      </p>
      {borrower.loading ? <Loading what="Loading the borrower's guarantors" /> : null}
      <ErrorBanner error={borrower.error} />
      {!borrower.loading && held.length === 0 ? (
        <p className="muted">{loan.borrower_name} has no guarantors on file.</p>
      ) : null}
      {held.map((g) => (
        <Check
          key={g.id}
          name={`guarantor_${g.id}`}
          label={`${g.full_name} (${g.national_id})`}
          defaultChecked={linked.has(g.id)}
        />
      ))}
    </FormModal>
  )
}

/**
 * Delete a loan captured in error or as a test (administrators only). Asks the
 * server first whether the loan can go: once money has really moved, or the loan
 * sits in closed books, it says why not instead of offering the button.
 */
function DeleteLoanModal({ loan, onClose, onDeleted }) {
  const { toastError } = useToast()
  const [check, setCheck] = useState(null)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    get(`/api/loans/${loan.id}/delete`).then(setCheck).catch((err) => {
      toastError(err)
      onClose()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loan.id])

  async function submit(values) {
    setBusy(true)
    try {
      await post(`/api/loans/${loan.id}/delete`, { reason: values.reason, confirm: typed })
      onDeleted()
    } catch (err) {
      toastError(err)
      setBusy(false)
    }
  }

  if (!check) {
    return (
      <Modal title={`Delete ${loan.loan_no}`} onClose={onClose}>
        <Loading what="Checking whether the loan can be deleted" />
      </Modal>
    )
  }
  if (!check.can_delete) {
    return (
      <Modal title={`${loan.loan_no} cannot be deleted`} onClose={onClose}>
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
      title={`Delete ${loan.loan_no}`}
      submitLabel="Delete loan"
      busy={busy}
      submitDisabled={typed.trim().toUpperCase() !== loan.loan_no.toUpperCase()}
      onClose={onClose}
      onSubmit={submit}
    >
      <p>
        This removes the loan for <strong>{loan.borrower_name}</strong> completely: its schedule,
        its transactions and every journal entry it posted, as if it had never been captured. Use
        it only for a loan entered by mistake or as a test. It cannot be undone; the audit log
        keeps a note that it existed.
      </p>
      <Field as="textarea" label="Reason" name="reason" rows={2} required />
      <Field
        label={`Type ${loan.loan_no} to confirm`}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        autoComplete="off"
      />
    </FormModal>
  )
}

export default function LoanDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { can } = useAuth()
  const minPostingDate = useMinPostingDate()
  const { toast, toastError } = useToast()
  const { data: loan, error, loading, reload } = useApi(`/api/loans/${id}`)
  // Everything on this page is in the loan's own currency, the amounts typed in too.
  const lmoney = (value) => money(value, loan?.currency)
  const code = currencyOf(loan?.currency)

  const [searchParams] = useSearchParams()
  const [tab, setTab] = useState(searchParams.get('tab') || 'schedule')
  const [action, setAction] = useState(null) // { kind, txnId? }
  const [statement, setStatement] = useState(null)
  const [statementPeriod, setStatementPeriod] = useState({ start: '', end: today() })
  const [settlement, setSettlement] = useState(null)
  const [busy, setBusy] = useState(false)

  /** Run a lifecycle action, then refresh the loan. */
  async function run(promise, message) {
    setBusy(true)
    try {
      await promise
      setAction(null)
      toast(message)
      reload()
    } catch (err) {
      toastError(err)
    } finally {
      setBusy(false)
    }
  }

  async function openStatement() {
    try {
      setStatement(await get(`/api/loans/${id}/statement${qs(statementPeriod)}`))
    } catch (err) {
      toastError(err)
    }
  }

  /** A new period: re-read the statement for it, so the screen and the downloads agree. */
  async function changePeriod(period) {
    setStatementPeriod(period)
    try {
      setStatement(await get(`/api/loans/${id}/statement${qs(period)}`))
    } catch (err) {
      toastError(err)
    }
  }

  /**
   * Open WhatsApp with today's reminder or arrears notice typed in. The window is
   * opened before the request, inside the click, or the browser blocks it as a
   * pop-up; the address is filled in when the message arrives.
   */
  async function openWhatsApp() {
    const tab = window.open('', '_blank')
    try {
      const result = await post(`/api/loans/${id}/whatsapp`)
      if (tab) tab.location.href = result.url
      else window.location.href = result.url
      toast(`WhatsApp opened for ${result.phone}. Press send there; it is noted on the Messages page.`)
    } catch (err) {
      tab?.close()
      toastError(err)
    }
  }

  async function openSettlement() {
    try {
      setSettlement(await get(`/api/loans/${id}/settlement-quote`))
    } catch (err) {
      toastError(err)
    }
  }

  if (loading && !loan) return <Loading what="Loading loan" />
  if (error) return <ErrorBanner error={error} onRetry={reload} />
  if (!loan) return null

  const canLoans = can('loans')
  const canApprove = can('approve')
  const canDisburse = can('disburse')
  const canCash = can('cash')
  const canCollections = can('collections')
  const canReverse = can('reverse')
  const canSupervise = can('supervise')
  const canRestructure = can('restructure')
  const arrears = num(loan.arrears_amount) ?? 0
  const active = loan.status === 'active'

  const openAgreement = () =>
    openHtml(`/api/loans/${id}/agreement`, `Agreement ${loan.loan_no}`).catch(toastError)
  // The rarer and riskier actions, in a menu so the everyday ones keep to one
  // row (ten buttons wrapped to two rows on a laptop and four on a phone). Each
  // needs the same right as before; write-off goes last, in red, away from the
  // repayment buttons.
  const more = [
    { label: 'Agreement', onSelect: openAgreement },
    ...(canLoans && active
      ? [{ label: 'Top up', onSelect: () => setAction({ kind: 'topup' }) }]
      : []),
    ...(canSupervise && active
      ? [
          {
            label: 'Accrue penalties',
            disabled: busy,
            onSelect: () => run(post(`/api/loans/${id}/accrue-penalties`), 'Penalties accrued'),
          },
        ]
      : []),
    ...(canRestructure && active
      ? [
          { label: 'Waive penalties', onSelect: () => setAction({ kind: 'waive' }) },
          { label: 'Reschedule', onSelect: () => setAction({ kind: 'reschedule' }) },
          { label: 'Write off', danger: true, onSelect: () => setAction({ kind: 'writeoff' }) },
        ]
      : []),
    // For a loan captured in error or as a test. Administrators only; the dialog
    // asks the server whether the loan can go before it offers to delete it.
    ...(can('admin')
      ? [{ label: 'Delete loan', danger: true, onSelect: () => setAction({ kind: 'delete' }) }]
      : []),
  ]

  return (
    <>
      <PageHeader
        title={
          <>
            {loan.loan_no} <Badge value={loan.status} />
          </>
        }
        meta={`${loan.borrower_name} · ${loan.product_name}`}
      >
        {canCash && active ? (
          <>
            <button
              type="button"
              className="btn primary"
              onClick={() => setAction({ kind: 'repay' })}
            >
              Post repayment
            </button>
            <button type="button" className="btn" onClick={openSettlement}>
              Settle early
            </button>
          </>
        ) : null}
        {canApprove && loan.status === 'pending' ? (
          <>
            <button
              type="button"
              className="btn primary"
              onClick={() => run(post(`/api/loans/${id}/approve`), 'Loan approved')}
              disabled={busy}
            >
              Approve
            </button>
            <button type="button" className="btn danger" onClick={() => setAction({ kind: 'reject' })}>
              Reject
            </button>
          </>
        ) : null}
        {canDisburse && loan.status === 'approved' ? (
          <button
            type="button"
            className="btn primary"
            onClick={() => setAction({ kind: 'disburse' })}
          >
            Disburse
          </button>
        ) : null}
        {canApprove && loan.status === 'approved' ? (
          <button type="button" className="btn danger" onClick={() => setAction({ kind: 'reject' })}>
            Reject
          </button>
        ) : null}
        {canCash && loan.status === 'written_off' ? (
          <button
            type="button"
            className="btn primary"
            onClick={() => setAction({ kind: 'recovery' })}
          >
            Record a recovery
          </button>
        ) : null}
        {(canCollections || can('messages')) && active ? (
          <button
            type="button"
            className="btn"
            onClick={openWhatsApp}
            title={arrears > 0 ? 'Send the arrears notice from WhatsApp' : 'Send the next instalment reminder from WhatsApp'}
          >
            <Icon name="message" size={15} />
            WhatsApp
          </button>
        ) : null}
        <button type="button" className="btn" onClick={openStatement}>
          Statement
        </button>
        {/* A menu of one is just a button. */}
        {more.length > 1 ? (
          <ActionMenu label="More actions" items={more} />
        ) : (
          <button type="button" className="btn" onClick={more[0].onSelect}>
            {more[0].label}
          </button>
        )}
      </PageHeader>

      <SignaturePanel loan={loan} />

      <div className="grid cols-3">
        <div className="card">
          <h3>Loan</h3>
          <KeyValues
            items={[
              [
                'Borrower',
                <Link key="b" to={`/borrowers/${loan.borrower_id}`}>
                  {loan.borrower_name}
                </Link>,
              ],
              ['Product', loan.product_name],
              ['Principal', lmoney(loan.principal)],
              [
                'Rate',
                `${pct(loan.interest_rate_pct)} per month, ${rateMethodLabel(loan.rate_method).toLowerCase()}`,
              ],
              ['Term', termText(loan.term_months, loan.repayment_frequency)],
              [
                `${frequencyLabel(loan.repayment_frequency)} instalment`,
                lmoney(loan.instalment_amount),
              ],
              ['Total interest', lmoney(loan.total_interest)],
              [
                'Upfront fees',
                lmoney(
                  (num(loan.admin_fee) ?? 0) +
                    (num(loan.insurance_fee) ?? 0) +
                    (num(loan.other_charges) ?? 0),
                ),
              ],
              ['Total cost of credit', lmoney(loan.total_cost_of_credit)],
              [
                'APR, fees included',
                loan.apr_pct === null || loan.apr_pct === undefined ? '-' : `${pct(loan.apr_pct)} a year`,
              ],
              ...(loan.external_ref ? [['Previous system number', loan.external_ref]] : []),
              ['Officer', loan.officer_name || '-'],
              ...(loan.collector_name ? [['Collector', loan.collector_name]] : []),
              ['Branch', loan.branch_name || '-'],
              ...(loan.group_name ? [['Group', loan.group_name]] : []),
              ...(loan.refinanced_from_no
                ? [
                    [
                      'Tops up',
                      <Link key="r" to={`/loans/${loan.refinanced_from_id}`}>
                        {loan.refinanced_from_no}
                      </Link>,
                    ],
                  ]
                : []),
              ['Purpose', loan.purpose || '-'],
            ]}
          />
        </div>
        <div className="card">
          <h3>Dates</h3>
          {/* Only the dates the loan has reached: "Closed -" and "Rejection reason -"
              on a running loan read as something missing. */}
          <KeyValues
            items={[
              ['Applied', loan.application_date || '-'],
              ['Approved', loan.approved_at ? dateOnly(loan.approved_at) : null],
              ['Disbursed', loan.disbursement_date],
              ['First instalment', loan.first_instalment_date],
              ['Maturity', loan.maturity_date],
              [
                loan.status === 'written_off' ? 'Written off' : 'Closed',
                loan.closed_at ? dateOnly(loan.closed_at) : null,
              ],
              ['Rejection reason', loan.rejection_reason],
            ].filter(([, value]) => value)}
          />
        </div>
        <div className="card">
          <h3>Balances</h3>
          <KeyValues
            items={[
              ['Principal outstanding', lmoney(loan.principal_outstanding)],
              ['Interest outstanding', lmoney(loan.interest_outstanding)],
              ['Penalties outstanding', lmoney(loan.penalties_outstanding)],
              ...((num(loan.charges_outstanding) ?? 0) > 0
                ? [['Charges outstanding', lmoney(loan.charges_outstanding)]]
                : []),
              ['Total outstanding', <strong key="t">{lmoney(loan.total_outstanding)}</strong>],
              ['Total paid', lmoney(loan.total_paid)],
              [
                'Arrears',
                arrears > 0 ? (
                  <span className="tag-danger">
                    {lmoney(loan.arrears_amount)} ({plural(loan.days_in_arrears, 'day')})
                  </span>
                ) : (
                  <span className="tag-ok">None</span>
                ),
              ],
            ]}
          />
        </div>
      </div>

      <div className="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'schedule'}
          onClick={() => setTab('schedule')}
        >
          Repayment schedule
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'transactions'}
          onClick={() => setTab('transactions')}
        >
          Transactions ({loan.transactions.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'notes'}
          onClick={() => setTab('notes')}
        >
          Follow-ups ({loan.notes?.length ?? 0})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'security'}
          onClick={() => setTab('security')}
        >
          Security ({loan.collateral?.length ?? 0})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'charges'}
          onClick={() => setTab('charges')}
        >
          Charges ({loan.charges?.length ?? 0})
        </button>
        {loan.scorecard ? (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'score'}
            onClick={() => setTab('score')}
          >
            {/* Not "(60)": beside "Transactions (3)" that read as a count. */}
            Credit score {loan.scorecard.score}/100
          </button>
        ) : null}
      </div>

      {tab === 'schedule' ? (
        loan.schedule.length === 0 ? (
          <p className="muted">The schedule is generated on disbursement.</p>
        ) : (
          <DataTable
            caption="Repayment schedule"
            rows={loan.schedule}
            columns={[
              { key: 'n', header: '#', num: true, render: (r) => r.number },
              { key: 'due', header: 'Due date', render: (r) => r.due_date },
              // Before and after are the scheduled principal either side of the
              // instalment; "Still due" is what the instalment itself still owes.
              {
                key: 'opening',
                header: 'Principal before',
                num: true,
                render: (r) => fmt(r.opening_balance),
              },
              { key: 'principal', header: 'Principal', num: true, render: (r) => fmt(r.principal_due) },
              { key: 'interest', header: 'Interest', num: true, render: (r) => fmt(r.interest_due) },
              { key: 'penalty', header: 'Penalty', num: true, render: (r) => fmt(r.penalty_due) },
              { key: 'charge', header: 'Charges', num: true, render: (r) => fmt(r.charge_due) },
              { key: 'total', header: 'Total due', num: true, render: (r) => fmt(r.total_due) },
              { key: 'paid', header: 'Paid', num: true, render: (r) => fmt(r.total_paid) },
              {
                key: 'balance',
                header: 'Still due',
                num: true,
                render: (r) =>
                  (num(r.balance) ?? 0) > 0 && r.status === 'overdue' ? (
                    <span className="tag-danger">{fmt(r.balance)}</span>
                  ) : (
                    fmt(r.balance)
                  ),
              },
              {
                key: 'closing',
                header: 'Principal after',
                num: true,
                render: (r) => fmt(r.closing_balance),
              },
              { key: 'status', header: 'Status', render: (r) => <Badge value={r.status} /> },
              { key: 'paid_on', header: 'Paid on', render: (r) => r.paid_date || '-' },
            ]}
          />
        )
      ) : tab === 'score' ? (
        <div className="card">
          <h3>Credit assessment at application</h3>
          <p className="muted" style={{ marginTop: 0, fontSize: 12 }}>
            Advisory. The hard rules — affordability, KYC, blacklist, one open loan at a time —
            are enforced separately and cannot be scored around.
          </p>
          <Scorecard card={loan.scorecard} />
        </div>
      ) : tab === 'charges' ? (
        <div className="card">
          <div className="row between" style={{ marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>Fees and charges</h3>
            {canLoans ? (
              <button
                type="button"
                className="btn small"
                onClick={() => setAction({ kind: 'charge' })}
              >
                Raise a charge
              </button>
            ) : null}
          </div>
          <DataTable
            caption="Loan charges"
            rows={loan.charges || []}
            empty="Nothing beyond the fees deducted at disbursement"
            columns={[
              { key: 'date', header: 'Raised', render: (c) => c.applied_on },
              { key: 'name', header: 'Charge', render: (c) => c.name },
              { key: 'amount', header: 'Amount', num: true, render: (c) => fmt(c.amount) },
              {
                key: 'collection',
                header: 'Recovered',
                render: (c) =>
                  c.collection === 'balance' ? (
                    <span className="tag-warn">
                      Added to instalment {c.instalment_number ?? '-'}
                    </span>
                  ) : (
                    <span className="tag-ok">Collected at the counter</span>
                  ),
              },
            ]}
          />
          <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
            A charge collected at the counter is paid there and then and never touches the loan
            balance. One added to the balance rides on the next unpaid instalment, and the
            repayment waterfall takes it after penalties and before interest.
          </p>
        </div>
      ) : tab === 'security' ? (
        <div className="card">
          <div className="row between" style={{ marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>Security pledged</h3>
            {canLoans ? (
              <button
                type="button"
                className="btn small"
                onClick={() => setAction({ kind: 'collateral' })}
              >
                Pledge security
              </button>
            ) : null}
          </div>
          <DataTable
            caption="Collateral"
            rows={loan.collateral || []}
            empty="Nothing pledged against this loan"
            columns={[
              { key: 'type', header: 'Type', render: (c) => humanise(c.type) },
              { key: 'description', header: 'Description', render: (c) => c.description },
              { key: 'reference', header: 'Reference', render: (c) => c.reference || '-' },
              {
                key: 'value',
                header: 'Valuation',
                num: true,
                render: (c) => fmt(c.estimated_value),
              },
              { key: 'valued', header: 'Valued on', render: (c) => c.valuation_date || '-' },
              {
                key: 'status',
                header: 'Status',
                render: (c) => (
                  <span className={c.status === 'pledged' ? 'tag-ok' : 'muted'}>
                    {humanise(c.status)}
                  </span>
                ),
              },
              { key: 'by', header: 'Recorded by', render: (c) => c.recorded_by_name || '-' },
              {
                key: 'actions',
                header: '',
                render: (c) =>
                  canLoans ? (
                    <div className="row" style={{ gap: 6 }}>
                      {c.status === 'pledged' ? (
                        <button
                          type="button"
                          className="btn small"
                          onClick={() =>
                            run(
                              patch(`/api/loans/${id}/collateral/${c.id}`, { status: 'released' }),
                              'Security released',
                            )
                          }
                        >
                          Release
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => {
                          if (window.confirm(`Remove ${c.description}?`)) {
                            run(del(`/api/loans/${id}/collateral/${c.id}`), 'Security removed')
                          }
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  ) : null,
              },
            ]}
          />
          {(loan.collateral || []).length > 0 ? (
            <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
              Total valuation{' '}
              {lmoney(
                (loan.collateral || [])
                  .filter((c) => c.status === 'pledged')
                  .reduce((sum, c) => sum + (num(c.estimated_value) ?? 0), 0),
              )}{' '}
              against {lmoney(loan.total_outstanding)} outstanding.
            </p>
          ) : null}

          <div className="row between" style={{ margin: '20px 0 12px' }}>
            <h3 style={{ margin: 0 }}>Guarantors of this loan</h3>
            {canLoans && ['pending', 'approved'].includes(loan.status) ? (
              <button
                type="button"
                className="btn small"
                onClick={() => setAction({ kind: 'guarantors' })}
              >
                Change guarantors
              </button>
            ) : null}
          </div>
          <DataTable
            caption="Guarantors of this loan"
            rows={loan.guarantors || []}
            empty="Nobody guarantees this loan"
            columns={[
              { key: 'name', header: 'Name', render: (g) => g.full_name },
              { key: 'id', header: 'National ID', render: (g) => g.national_id },
              { key: 'phone', header: 'Phone', render: (g) => g.phone },
              {
                key: 'relationship',
                header: 'Relationship',
                render: (g) => g.relationship_to_borrower || '-',
              },
            ]}
          />
          <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
            These are the guarantors printed on the agreement. They can be changed until the loan is
            disbursed; a guarantor added to the borrower later does not stand behind this loan.
          </p>
        </div>
      ) : tab === 'notes' ? (
        <div className="card">
          <div className="row between" style={{ marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>Collections follow-ups</h3>
            {canCash ? (
              <button
                type="button"
                className="btn small"
                onClick={() => setAction({ kind: 'note' })}
              >
                Add follow-up
              </button>
            ) : null}
          </div>
          {(loan.notes || []).length === 0 ? (
            <p className="muted">
              Nothing recorded. Log what was tried and what the borrower promised, so the next
              person picking this up is not starting from scratch.
            </p>
          ) : (
            loan.notes.map((note) => (
              <div className={`note-card ${note.resolved ? 'resolved' : ''}`} key={note.id}>
                <div className="note-meta">
                  {dateTime(note.created_at)} · {note.author_name || 'system'}
                  {note.next_action_date ? ` · next action ${note.next_action_date}` : ''}
                  {note.promised_amount
                    ? ` · promised ${lmoney(note.promised_amount)}${
                        note.promised_date ? ` by ${note.promised_date}` : ''
                      }`
                    : ''}
                  {note.resolved ? ' · resolved' : ''}
                </div>
                <div className="note-body">{note.body}</div>
                {canCash ? (
                  <div className="row" style={{ marginTop: 8 }}>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() =>
                        run(
                          patch(`/api/loans/${id}/notes/${note.id}`, { resolved: !note.resolved }),
                          note.resolved ? 'Follow-up reopened' : 'Follow-up resolved',
                        )
                      }
                    >
                      {note.resolved ? 'Reopen' : 'Mark resolved'}
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => {
                        if (window.confirm('Delete this follow-up?')) {
                          run(del(`/api/loans/${id}/notes/${note.id}`), 'Follow-up deleted')
                        }
                      }}
                    >
                      Delete
                    </button>
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      ) : (
        <DataTable
          caption="Transactions"
          rows={loan.transactions}
          empty="No transactions yet"
          columns={[
            { key: 'id', header: 'ID', num: true, render: (t) => t.id },
            { key: 'date', header: 'Date', render: (t) => t.txn_date },
            { key: 'type', header: 'Type', render: (t) => <Badge value={t.txn_type} /> },
            { key: 'amount', header: 'Amount', num: true, render: (t) => fmt(t.amount) },
            {
              key: 'principal',
              header: 'Principal',
              num: true,
              render: (t) => fmt(t.principal_component),
            },
            {
              key: 'interest',
              header: 'Interest',
              num: true,
              render: (t) => fmt(t.interest_component),
            },
            {
              key: 'penalty',
              header: 'Penalty',
              num: true,
              render: (t) => fmt(t.penalty_component),
            },
            {
              key: 'charge',
              header: 'Charge',
              num: true,
              render: (t) => fmt(t.charge_component),
            },
            {
              key: 'method',
              header: 'Method',
              render: (t) => (t.method ? humanise(t.method) : '-'),
            },
            { key: 'reference', header: 'Reference', render: (t) => t.reference || '-' },
            { key: 'narration', header: 'Narration', render: (t) => t.narration || '' },
            {
              key: 'actions',
              header: '',
              render: (t) =>
                t.reversed ? (
                  <span className="tag-danger">Reversed</span>
                ) : t.txn_type === 'repayment' && canReverse && loan.status !== 'written_off' ? (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => setAction({ kind: 'reverse', txnId: t.id })}
                  >
                    Reverse
                  </button>
                ) : null,
            },
          ]}
        />
      )}

      {/* ----------------------------------------------------------- actions */}
      {action?.kind === 'reject' ? (
        <FormModal
          title="Reject loan"
          busy={busy}
          onClose={() => setAction(null)}
          onSubmit={(v) => run(post(`/api/loans/${id}/reject`, v), 'Loan rejected')}
        >
          <Field as="textarea" label="Reason" name="reason" rows={3} required />
        </FormModal>
      ) : null}

      {action?.kind === 'disburse' ? (
        <FormModal
          title="Disburse loan"
          submitLabel="Disburse"
          busy={busy}
          onClose={() => setAction(null)}
          onSubmit={(v) => run(post(`/api/loans/${id}/disburse`, v), 'Loan disbursed')}
        >
          <p className="muted">
            Disbursing generates the amortisation schedule and posts the advance net of the{' '}
            {lmoney(
              (num(loan.admin_fee) ?? 0) + (num(loan.insurance_fee) ?? 0) + (num(loan.other_charges) ?? 0),
            )}{' '}
            upfront fees and charges.
          </p>
          <PeriodNotice date={today()} />
          <div className="grid cols-2">
            <Field
              label="Disbursement date"
              type="date"
              name="disbursement_date"
              min={minPostingDate}
              defaultValue={today()}
            />
            <Field
              label="First instalment date"
              type="date"
              name="first_instalment_date"
              hint="Leave blank for the borrower's next payday"
            />
            <Field as="select" label="Method" name="method" defaultValue="bank_transfer">
              <option value="bank_transfer">Bank transfer</option>
              <option value="mobile_money">Mobile money</option>
              <option value="cash">Cash</option>
            </Field>
            <Field label="Reference" name="reference" />
          </div>
        </FormModal>
      ) : null}

      {action?.kind === 'topup' ? (
        <TopUpModal
          loanId={id}
          loan={loan}
          busy={busy}
          onClose={() => setAction(null)}
          onApply={(body) =>
            run(post(`/api/loans/${id}/top-up`, body), 'Top-up application captured')
          }
        />
      ) : null}

      {action?.kind === 'charge' ? (
        <FormModal
          title="Raise a charge"
          submitLabel="Raise charge"
          busy={busy}
          onClose={() => setAction(null)}
          onSubmit={(v) => run(post(`/api/loans/${id}/charges`, v), 'Charge raised')}
        >
          <div className="grid cols-2">
            <Field label="What it is for" name="name" required />
            <Field
              label={`Amount (${code})`}
              type="number"
              step="0.01"
              min="0.01"
              name="amount"
              required
            />
            <Field
              label="Raised on"
              type="date"
              name="applied_on"
              min={minPostingDate}
              defaultValue={today()}
            />
            <Field
              as="select"
              label="How it is recovered"
              name="collection"
              defaultValue="counter"
              hint={
                loan.status === 'active'
                  ? undefined
                  : 'Only an active loan can carry a charge on its balance'
              }
            >
              <option value="counter">Collected at the counter now</option>
              {loan.status === 'active' ? (
                <option value="balance">Added to the loan balance</option>
              ) : null}
            </Field>
          </div>
          <p className="muted" style={{ marginBottom: 0 }}>
            Added to the balance, the charge rides on the next unpaid instalment and is taken
            after penalties and before interest. Collected at the counter, it is cash in today and
            the loan is untouched.
          </p>
        </FormModal>
      ) : null}

      {action?.kind === 'guarantors' ? (
        <GuarantorsModal
          loan={loan}
          busy={busy}
          onClose={() => setAction(null)}
          onSave={(ids) =>
            run(put(`/api/loans/${id}/guarantors`, { guarantor_ids: ids }), 'Guarantors updated')
          }
        />
      ) : null}

      {action?.kind === 'collateral' ? (
        <FormModal
          title="Pledge security against this loan"
          submitLabel="Record security"
          busy={busy}
          onClose={() => setAction(null)}
          onSubmit={(v) => run(post(`/api/loans/${id}/collateral`, v), 'Security recorded')}
        >
          <div className="grid cols-2">
            <Field as="select" label="Type" name="type" defaultValue="vehicle">
              <option value="vehicle">Vehicle</option>
              <option value="property">Property</option>
              <option value="equipment">Equipment</option>
              <option value="livestock">Livestock</option>
              <option value="cash_deposit">Cash deposit</option>
              <option value="guarantee">Third-party guarantee</option>
              <option value="other">Other</option>
            </Field>
            <Field
              label="Reference"
              name="reference"
              hint="Registration number, title deed, serial number"
            />
          </div>
          <Field label="Description" name="description" required />
          <div className="grid cols-2">
            <Field
              label={`Estimated value (${code})`}
              type="number"
              step="0.01"
              min="0"
              name="estimated_value"
              required
            />
            <Field label="Valued on" type="date" name="valuation_date" defaultValue={today()} />
          </div>
          <Field as="textarea" label="Notes" name="notes" rows={2} />
        </FormModal>
      ) : null}

      {action?.kind === 'recovery' ? (
        <FormModal
          title="Record a recovery"
          submitLabel="Record recovery"
          busy={busy}
          onClose={() => setAction(null)}
          onSubmit={(v) => run(post(`/api/loans/${id}/recovery`, v), 'Recovery recorded')}
        >
          <p className="muted" style={{ marginTop: 0 }}>
            Money collected after this loan was written off. The loan's balances stay at zero —
            they left the book at write-off — and the receipt goes to recovery income.
          </p>
          <div className="grid cols-2">
            <Field
              label={`Amount (${code})`}
              type="number"
              step="0.01"
              min="0.01"
              name="amount"
              required
            />
            <Field
              label="Date"
              type="date"
              name="txn_date"
              min={minPostingDate}
              defaultValue={today()}
            />
            <Field as="select" label="Method" name="method" defaultValue="cash">
              <option value="cash">Cash</option>
              <option value="bank_transfer">Bank transfer</option>
              <option value="mobile_money">Mobile money</option>
              <option value="salary_deduction">Salary deduction</option>
            </Field>
            <Field label="Reference" name="reference" />
          </div>
          <Field label="Narration" name="narration" />
        </FormModal>
      ) : null}

      {action?.kind === 'note' ? (
        <FormModal
          title="Add a collections follow-up"
          submitLabel="Save follow-up"
          busy={busy}
          onClose={() => setAction(null)}
          onSubmit={(v) => run(post(`/api/loans/${id}/notes`, v), 'Follow-up saved')}
        >
          <Field as="textarea" label="What happened" name="body" rows={3} required />
          <div className="grid cols-3">
            <Field label="Next action date" type="date" name="next_action_date" />
            <Field
              label={`Amount promised (${code})`}
              type="number"
              step="0.01"
              min="0"
              name="promised_amount"
            />
            <Field label="Promised by" type="date" name="promised_date" />
          </div>
        </FormModal>
      ) : null}

      {action?.kind === 'repay' ? (
        <FormModal
          title="Post repayment"
          submitLabel="Post repayment"
          busy={busy}
          onClose={() => setAction(null)}
          onSubmit={(v) => run(post(`/api/loans/${id}/repayments`, v), 'Repayment posted')}
        >
          <PeriodNotice date={today()} />
          <div className="grid cols-2">
            <Field
              label={`Amount (${code})`}
              type="number"
              step="0.01"
              min="0.01"
              max={loan.total_outstanding}
              name="amount"
              required
              defaultValue={arrears > 0 ? loan.arrears_amount : loan.instalment_amount}
            />
            <Field
              label="Date"
              type="date"
              name="txn_date"
              min={minPostingDate}
              defaultValue={today()}
            />
            <Field as="select" label="Method" name="method" defaultValue="cash">
              <option value="cash">Cash</option>
              <option value="salary_deduction">Salary deduction</option>
              <option value="bank_transfer">Bank transfer</option>
              <option value="mobile_money">Mobile money</option>
            </Field>
            <Field label="Reference" name="reference" />
          </div>
          <Field label="Narration" name="narration" />
          <p className="muted">
            Allocation order is penalties, then interest, then principal, oldest instalment first.
            Total outstanding is {lmoney(loan.total_outstanding)}; more than that is refused.
          </p>
        </FormModal>
      ) : null}

      {action?.kind === 'reverse' ? (
        <FormModal
          title={`Reverse transaction ${action.txnId}`}
          submitLabel="Reverse"
          busy={busy}
          onClose={() => setAction(null)}
          onSubmit={(v) =>
            run(
              post(`/api/loans/${id}/transactions/${action.txnId}/reverse`, v),
              'Transaction reversed',
            )
          }
        >
          <Field label="Reason" name="narration" required />
        </FormModal>
      ) : null}

      {action?.kind === 'waive' ? (
        <FormModal
          title="Waive penalties"
          submitLabel="Waive"
          busy={busy}
          onClose={() => setAction(null)}
          onSubmit={(v) => run(post(`/api/loans/${id}/waive-penalties`, v), 'Penalties waived')}
        >
          <Field
            label={`Amount (${code}, at most ${fmt(loan.penalties_outstanding)})`}
            type="number"
            step="0.01"
            min="0.01"
            max={loan.penalties_outstanding}
            name="amount"
            required
          />
          <Field label="Reason" name="narration" required />
        </FormModal>
      ) : null}

      {action?.kind === 'writeoff' ? (
        <FormModal
          title="Write off loan"
          submitLabel="Write off"
          busy={busy}
          onClose={() => setAction(null)}
          onSubmit={(v) => run(post(`/api/loans/${id}/write-off`, v), 'Loan written off')}
        >
          <p>
            This writes off <strong>{lmoney(loan.total_outstanding)}</strong> and closes the loan. It
            cannot be undone.
          </p>
          <Field as="textarea" label="Reason" name="narration" rows={3} required />
        </FormModal>
      ) : null}

      {action?.kind === 'delete' ? (
        <DeleteLoanModal
          loan={loan}
          onClose={() => setAction(null)}
          onDeleted={() => {
            toast(`${loan.loan_no} deleted`)
            navigate('/loans')
          }}
        />
      ) : null}

      {action?.kind === 'reschedule' ? (
        <FormModal
          title="Reschedule loan"
          submitLabel="Reschedule"
          busy={busy}
          onClose={() => setAction(null)}
          onSubmit={(v) => run(post(`/api/loans/${id}/reschedule`, v), 'Loan rescheduled')}
        >
          <p className="muted">
            Outstanding principal, overdue interest and penalties are capitalised into a new
            schedule. Unearned future interest on the old schedule is dropped.
          </p>
          <div className="grid cols-2">
            <Field
              label={`New term (${termUnit(loan.repayment_frequency)})`}
              type="number"
              min="1"
              name="new_term_months"
              required
              defaultValue={loan.term_months}
              hint={`${frequencyLabel(loan.repayment_frequency)} instalments, as before`}
            />
            <Field
              label="New rate (%/month)"
              type="number"
              step="0.001"
              name="new_interest_rate_pct"
              hint={`Blank keeps ${pct(loan.interest_rate_pct)}`}
            />
            <Field label="First instalment date" type="date" name="first_instalment_date" />
            <Field label="Narration" name="narration" defaultValue="Loan rescheduled" />
          </div>
        </FormModal>
      ) : null}

      {settlement ? (
        <Modal
          title={`Early settlement - ${settlement.loan_no}`}
          onClose={() => setSettlement(null)}
        >
          <p className="muted" style={{ marginTop: 0 }}>
            Interest already fallen due is payable. Interest on instalments not yet due has not
            been earned, so it is rebated rather than collected.
          </p>
          <KeyValues
            items={[
              ['Quoted as at', settlement.as_of],
              ['Principal outstanding', lmoney(settlement.principal_outstanding)],
              ['Interest accrued to date', lmoney(settlement.interest_accrued)],
              ['Penalties outstanding', lmoney(settlement.penalties_outstanding)],
              // Part of the settlement figure, so shown when there is any: without
              // it the lines did not add up to the figure.
              ...((num(settlement.charges_outstanding) ?? 0) > 0
                ? [['Charges outstanding', lmoney(settlement.charges_outstanding)]]
                : []),
              [
                'Interest rebate',
                <span key="r" className="tag-ok">
                  −{lmoney(settlement.interest_rebate)}
                </span>,
              ],
              [
                'Settlement figure',
                <strong key="s" style={{ fontSize: 16 }}>
                  {lmoney(settlement.settlement_amount)}
                </strong>,
              ],
              ['If run to term', lmoney(settlement.total_outstanding)],
              [
                'Borrower saves',
                <span key="v" className="tag-ok">
                  {lmoney(settlement.saving_vs_running_to_term)}
                </span>,
              ],
            ]}
          />
          <form
            style={{ marginTop: 16 }}
            onSubmit={(event) => {
              event.preventDefault()
              const form = event.currentTarget
              const values = {}
              for (const element of form.elements) {
                if (element.name) values[element.name] = element.value || null
              }
              setSettlement(null)
              run(post(`/api/loans/${id}/settle`, values), 'Loan settled and closed')
            }}
          >
            <div className="grid cols-2">
              <Field as="select" label="Method" name="method" defaultValue="bank_transfer">
                <option value="bank_transfer">Bank transfer</option>
                <option value="cash">Cash</option>
                <option value="mobile_money">Mobile money</option>
                <option value="salary_deduction">Salary deduction</option>
              </Field>
              <Field label="Reference" name="reference" />
            </div>
            <Field label="Narration" name="narration" defaultValue="Early settlement" />
            <div className="row">
              <button className="btn primary" type="submit" disabled={busy}>
                Take {lmoney(settlement.settlement_amount)} and close
              </button>
              <button type="button" className="btn" onClick={() => setSettlement(null)}>
                Cancel
              </button>
            </div>
          </form>
        </Modal>
      ) : null}

      {statement ? (
        <Modal
          title={`Loan statement - ${statement.loan_no}`}
          wide
          onClose={() => setStatement(null)}
          footer={
            <ExportButtons
              small
              path={`/api/loans/${id}/statement${qs(statementPeriod)}`}
              name={`statement_${statement.loan_no}`}
              formats={['pdf', 'xlsx']}
            />
          }
        >
          <div className="row" style={{ alignItems: 'flex-end', marginBottom: 4 }}>
            <Field
              label="From"
              type="date"
              value={statementPeriod.start}
              onChange={(e) => changePeriod({ ...statementPeriod, start: e.target.value })}
            />
            <Field
              label="To"
              type="date"
              value={statementPeriod.end}
              onChange={(e) => changePeriod({ ...statementPeriod, end: e.target.value })}
            />
            <p className="muted" style={{ fontSize: 12, marginBottom: 14 }}>
              Leave From empty for the whole loan. The downloads cover the same period.
            </p>
          </div>
          <KeyValues
            items={[
              ['Borrower', `${statement.borrower} (${statement.national_id})`],
              ['Product', statement.product],
              [
                'Principal',
                `${lmoney(statement.principal)} at ${pct(statement.rate_pct)}/month over ` +
                  termText(statement.term, loan.repayment_frequency),
              ],
              [
                'Disbursed',
                `${statement.disbursement_date || '-'} (maturity ${statement.maturity_date || '-'})`,
              ],
              [
                'Total outstanding',
                <strong key="o">
                  {lmoney(statement.total_outstanding)} (principal{' '}
                  {fmt(statement.principal_outstanding)}, interest{' '}
                  {fmt(statement.interest_outstanding)}, penalties{' '}
                  {fmt(statement.penalties_outstanding)})
                </strong>,
              ],
            ]}
          />
          <p className="muted" style={{ fontSize: 12 }}>
            The balance is the principal, penalties and charges owed. Interest is charged on each
            instalment as it falls due, so it has its own column when paid, and the interest still
            to fall due is in the total outstanding above.
          </p>
          <DataTable
            caption="Statement lines"
            rows={[
              ...(statement.period_start
                ? [{ description: 'Opening balance', balance: statement.opening_balance }]
                : []),
              ...statement.lines,
            ]}
            rowKey={(row, index) => index}
            empty="No postings in this period"
            columns={[
              { key: 'date', header: 'Date', render: (r) => r.date || '' },
              { key: 'description', header: 'Description', wrap: true, render: (r) => r.description },
              { key: 'ref', header: 'Ref', render: (r) => r.reference || '' },
              {
                key: 'debit',
                header: 'Charged',
                num: true,
                render: (r) => (num(r.debit) ? fmt(r.debit) : ''),
              },
              {
                key: 'credit',
                header: 'Paid',
                num: true,
                render: (r) => (num(r.credit) ? fmt(r.credit) : ''),
              },
              {
                key: 'interest',
                header: 'Interest',
                num: true,
                render: (r) => (num(r.interest) ? fmt(r.interest) : ''),
              },
              { key: 'balance', header: 'Balance', num: true, render: (r) => fmt(r.balance) },
            ]}
          />
        </Modal>
      ) : null}
    </>
  )
}
