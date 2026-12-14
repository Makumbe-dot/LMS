import { useState } from 'react'

import DataTable from '../components/DataTable.jsx'
import { useToast } from '../components/Toast.jsx'
import { ExportButtons, ErrorBanner, Loading, PageHeader, Pager } from '../components/ui.jsx'
import { qs } from '../lib/api.js'
import { dateTime, firstOfMonth, humanise, today } from '../lib/format.js'
import { useApi, useDebounced } from '../lib/useApi.js'

/**
 * Every entity the backend writes to the audit log (the `entity` argument of each
 * audit() call in backend/core), with a label where the code does not read as
 * one. The API does not list them, so this is kept by hand: a new entity there
 * still shows in the log, it just cannot be filtered on until it is added here.
 */
const ENTITY_LABELS = {
  accounting_period: 'Accounting period',
  bank_statement: 'Bank statement',
  borrower: 'Borrower',
  branch: 'Branch',
  campaign: 'Message campaign',
  capital: 'Capital',
  charge: 'Charge',
  communication_rules: 'Message automation',
  communications: 'Communications',
  exchange_rate: 'Exchange rate',
  facility: 'Funding facility',
  group: 'Group',
  holiday: 'Public holiday',
  journal_entry: 'Ledger entry',
  ledger_account: 'Ledger account',
  loan: 'Loan',
  manual_journal: 'Journal',
  message_templates: 'Message wording',
  online_application: 'Online application',
  payouts: 'Payouts',
  product: 'Loan product',
  provision_run: 'Provision run',
  revaluation_run: 'Revaluation run',
  savings: 'Savings account',
  savings_product: 'Savings product',
  screening: 'Screening',
  settings: 'Settings',
  system: 'System',
  till: 'Teller till',
  user: 'User',
}
const ENTITIES = Object.keys(ENTITY_LABELS).sort((a, b) =>
  ENTITY_LABELS[a].localeCompare(ENTITY_LABELS[b]),
)
const entityLabel = (code) => ENTITY_LABELS[code] || humanise(code)

/** Actions whose code humanises badly; the rest read fine as "Run penalties". */
const ACTION_LABELS = {
  login: 'Signed in',
  logout: 'Signed out',
  lockout: 'Locked out',
  enable_mfa: 'Two-factor turned on',
  disable_mfa: 'Two-factor turned off',
  fx_revaluation: 'FX revaluation',
  whatsapp: 'WhatsApp message',
}
const actionLabel = (code) => ACTION_LABELS[code] || humanise(code)

export default function Audit() {
  const { toastError } = useToast()
  const [search, setSearch] = useState('')
  const [entity, setEntity] = useState('')
  const [start, setStart] = useState(firstOfMonth())
  const [end, setEnd] = useState(today())
  const [page, setPage] = useState(1)
  const debounced = useDebounced(search)

  const path = `/api/reports/audit${qs({
    q: debounced,
    entity,
    start,
    end,
    page,
    page_size: 100,
  })}`
  const { data, error, loading, reload } = useApi(path)

  const onFilter = (setter) => (event) => {
    setter(event.target.value)
    setPage(1)
  }

  return (
    <>
      <PageHeader
        title="Audit log"
        meta="Every posting and every decision, newest first"
      >
        <input
          type="search"
          placeholder="Search action or detail"
          value={search}
          onChange={onFilter(setSearch)}
          aria-label="Search the audit log"
          style={{ minWidth: 220 }}
        />
        <select value={entity} onChange={onFilter(setEntity)} aria-label="Filter by entity">
          <option value="">All entities</option>
          {ENTITIES.map((e) => (
            <option key={e} value={e}>
              {entityLabel(e)}
            </option>
          ))}
        </select>
        <label className="check">
          From&nbsp;
          <input type="date" value={start} onChange={onFilter(setStart)} />
        </label>
        <label className="check">
          To&nbsp;
          <input type="date" value={end} onChange={onFilter(setEnd)} />
        </label>
        <button type="button" className="btn" onClick={reload}>
          Refresh
        </button>
        <ExportButtons path={path} name={'audit_log'} />
      </PageHeader>

      <ErrorBanner error={error} onRetry={reload} />
      {loading && !data ? (
        <Loading what="Loading the audit log" />
      ) : (
        <>
          <DataTable
            caption="Audit log"
            rows={data?.results || []}
            empty="Nothing recorded in this window"
            columns={[
              { key: 'when', header: 'When', render: (r) => dateTime(r.created_at) },
              { key: 'user', header: 'User', render: (r) => r.username },
              {
                key: 'action',
                header: 'Action',
                render: (r) => <span title={r.action}>{actionLabel(r.action)}</span>,
              },
              {
                key: 'entity',
                header: 'Entity',
                render: (r) => `${entityLabel(r.entity)}${r.entity_id ? ` #${r.entity_id}` : ''}`,
              },
              { key: 'detail', header: 'Detail', render: (r) => r.detail || '' },
            ]}
          />
          <Pager meta={data} onPage={setPage} noun="entries" />
        </>
      )}
    </>
  )
}
