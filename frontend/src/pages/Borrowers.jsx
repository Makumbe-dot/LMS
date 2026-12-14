import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import DataTable from '../components/DataTable.jsx'
import SavedViews from '../components/SavedViews.jsx'
import { ErrorBanner, Loading, PageHeader, Pager } from '../components/ui.jsx'
import { qs } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { fmt } from '../lib/format.js'
import { useOrg } from '../lib/org.jsx'
import { useApi, useDebounced } from '../lib/useApi.js'

export default function Borrowers() {
  const { can } = useAuth()
  const { activeBranches } = useOrg()
  const navigate = useNavigate()
  const [search, setSearch] = useState('')
  const [branchId, setBranchId] = useState('')
  const [kyc, setKyc] = useState('')
  const [page, setPage] = useState(1)
  const debounced = useDebounced(search)

  const { data, error, loading, reload } = useApi(
    `/api/borrowers${qs({ q: debounced, branch_id: branchId, kyc, page, page_size: 50 })}`,
  )

  function applyView(view) {
    setSearch(view.q || '')
    setBranchId(view.branch_id || '')
    setKyc(view.kyc || '')
    setPage(1)
  }

  const onFilter = (setter) => (event) => {
    setter(event.target.value)
    setPage(1)
  }

  // Twelve columns ran past a 1440px screen and hid the loans and the blacklist
  // flag. The ID and phone now sit under the name, the branch shows only where
  // there is more than one, and the document count is left to the borrower's page.
  const columns = [
    { key: 'no', header: 'No.', render: (r) => r.borrower_no },
    {
      key: 'name',
      header: 'Borrower',
      render: (r) => (
        <>
          <div>
            {r.first_name} {r.last_name}
          </div>
          <small className="muted">
            {r.national_id} · {r.phone}
          </small>
        </>
      ),
    },
    {
      key: 'employer',
      header: 'Employer or business',
      wrap: true,
      render: (r) => r.employer || r.business_name || '-',
    },
    ...(activeBranches.length > 1
      ? [{ key: 'branch', header: 'Branch', render: (r) => r.branch_name || '-' }]
      : []),
    // A salary for the employed, what the business leaves for everyone else.
    { key: 'income', header: 'Net income', num: true, render: (r) => fmt(r.net_salary) },
    {
      key: 'kyc',
      header: 'KYC',
      render: (r) =>
        r.kyc_verified ? (
          <span className="tag-ok">Verified</span>
        ) : (
          <span className="tag-warn">Pending</span>
        ),
    },
    { key: 'active', header: 'Active loans', num: true, render: (r) => r.active_loans },
    {
      key: 'outstanding',
      header: 'Outstanding',
      num: true,
      render: (r) => fmt(r.total_outstanding),
    },
    {
      key: 'flags',
      header: 'Flags',
      render: (r) => (r.is_blacklisted ? <span className="tag-danger">Blacklisted</span> : ''),
    },
  ]

  return (
    <>
      <PageHeader title="Borrowers" meta={data ? `${data.count} on the register` : undefined}>
        <input
          type="search"
          placeholder="Search name, ID, phone, employer or business"
          value={search}
          onChange={onFilter(setSearch)}
          aria-label="Search borrowers"
          style={{ minWidth: 250 }}
        />
        {activeBranches.length > 1 ? (
          <select value={branchId} onChange={onFilter(setBranchId)} aria-label="Filter by branch">
            <option value="">All branches</option>
            {activeBranches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        ) : null}
        <select value={kyc} onChange={onFilter(setKyc)} aria-label="Filter by KYC status">
          <option value="">Any KYC status</option>
          <option value="1">KYC verified</option>
          <option value="0">KYC pending</option>
        </select>
        <SavedViews
          page="borrowers"
          current={{ q: search, branch_id: branchId, kyc }}
          onApply={applyView}
        />
        {can('borrowers') ? (
          <Link className="btn primary" to="/borrowers/new">
            New borrower
          </Link>
        ) : null}
      </PageHeader>

      <ErrorBanner error={error} onRetry={reload} />
      {loading && !data ? (
        <Loading what="Loading borrowers" />
      ) : (
        <>
          <Pager meta={data} onPage={setPage} noun="borrowers" counted />
          <DataTable
            caption="Borrower register"
            columns={columns}
            rows={data?.results || []}
            onRowClick={(row) => navigate(`/borrowers/${row.id}`)}
            empty={search ? 'No borrowers match that search' : 'No borrowers yet'}
          />
        </>
      )}
    </>
  )
}
