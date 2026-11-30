import { screen } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import { OFFICER, renderPage, stubApi } from '../test/harness.jsx'
import BorrowerDetail from './BorrowerDetail.jsx'

/**
 * A borrower's page: a blacklisted borrower says so at the top and offers no New
 * loan (the server would only refuse it), and stored codes read as words.
 */

const BORROWER = {
  id: 5,
  borrower_no: 'BR-000005',
  first_name: 'Chipo',
  last_name: 'Ncube',
  national_id: '63-111111C63',
  phone: '0772000111',
  gender: 'F',
  income_source: 'employed',
  net_salary: '900.00',
  payday: 25,
  kyc_verified: false,
  is_blacklisted: false,
  created_at: '2026-01-10T08:00:00Z',
  guarantors: [],
  documents: [
    {
      id: 1,
      doc_type: 'id',
      original_name: 'id.pdf',
      size_bytes: 2048,
      uploaded_at: '2026-01-10T08:00:00Z',
      download_url: '/x',
    },
  ],
  active_loans: 0,
  total_outstanding: '0.00',
}

function show(borrower) {
  stubApi({
    get: {
      '/api/borrowers/5/loans': [],
      '/api/borrowers/5/bureau': { configured: false, rows: [] },
      '/api/borrowers/5': borrower,
    },
  })
  renderPage(
    <Routes>
      <Route path="/borrowers/:id" element={<BorrowerDetail />} />
    </Routes>,
    { user: OFFICER, route: '/borrowers/5' },
  )
}

describe('the borrower page', () => {
  it('offers a new loan to a borrower in good standing, in plain words', async () => {
    show(BORROWER)

    expect(await screen.findByRole('link', { name: 'New loan' })).toBeInTheDocument()
    expect(screen.getByText('Female')).toBeInTheDocument()
    expect(screen.getByText('Pending')).toHaveClass('tag-warn')
    expect(screen.getByText(/^Identity document/)).toBeInTheDocument()
    // The bureau card loads on its own, after the borrower.
    expect(await screen.findByText(/ask your administrator to connect a credit bureau/i)).toBeInTheDocument()
  })

  it('says a blacklisted borrower is blacklisted and offers no new loan', async () => {
    show({ ...BORROWER, is_blacklisted: true })

    expect(await screen.findByText(/this borrower is blacklisted/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Edit' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'New loan' })).not.toBeInTheDocument()
  })
})
