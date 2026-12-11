import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import { ADMIN, OFFICER, renderPage, stubApi } from '../test/harness.jsx'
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

function show(borrower, user = OFFICER, deleteCheck = null) {
  const stubs = stubApi({
    get: {
      '/api/borrowers/5/delete': deleteCheck,
      '/api/borrowers/5/loans': [],
      '/api/borrowers/5/bureau': { configured: false, rows: [] },
      '/api/borrowers/5': borrower,
    },
  })
  renderPage(
    <Routes>
      <Route path="/borrowers/:id" element={<BorrowerDetail />} />
    </Routes>,
    { user, route: '/borrowers/5' },
  )
  return stubs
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

  it('offers deleting a borrower to administrators only', async () => {
    show(BORROWER)
    expect(await screen.findByRole('link', { name: 'Edit' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete borrower' })).toBeNull()
  })

  it('deletes a test borrower once their number is typed back', async () => {
    const { postSpy } = show(BORROWER, ADMIN, {
      borrower_no: 'BR-000005',
      can_delete: true,
      blockers: [],
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Delete borrower' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete Chipo Ncube' })
    const submit = within(dialog).getByRole('button', { name: 'Delete borrower' })
    expect(submit).toBeDisabled()
    await userEvent.type(within(dialog).getByLabelText('Reason'), 'Test borrower')
    await userEvent.type(within(dialog).getByLabelText('Type BR-000005 to confirm'), 'BR-000005')
    await userEvent.click(submit)
    expect(postSpy).toHaveBeenCalledWith('/api/borrowers/5/delete', {
      reason: 'Test borrower',
      confirm: 'BR-000005',
    })
  })

  it('says why a borrower with loans cannot be deleted', async () => {
    show(BORROWER, ADMIN, {
      borrower_no: 'BR-000005',
      can_delete: false,
      blockers: ['They still have 1 loan(s): LN-000001 (written off). Delete each loan first.'],
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Delete borrower' }))
    const dialog = await screen.findByRole('dialog', { name: 'Chipo Ncube cannot be deleted' })
    expect(within(dialog).getByText(/LN-000001/)).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Delete borrower' })).toBeNull()
  })
})
