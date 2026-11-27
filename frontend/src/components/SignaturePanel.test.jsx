import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { OFFICER, VIEWER, renderPage, stubApi } from '../test/harness.jsx'
import SignaturePanel from './SignaturePanel.jsx'

const LOAN = { id: 5, status: 'approved' }
const UNSIGNED = { required: true, signed: false, stale: false, pending: true }
const SIGNED = {
  required: true,
  signed: true,
  stale: false,
  pending: false,
  signed_at: '2026-03-02T09:15:00Z',
  phone: '0771234567',
  channel: 'counter',
}

describe('the signature panel', () => {
  it('sends the code the borrower reads out', async () => {
    const { postSpy } = stubApi({
      get: { '/api/loans/5/signature': UNSIGNED },
      post: { '/verify': {} },
    })
    renderPage(<SignaturePanel loan={LOAN} />, { user: OFFICER })
    expect(
      await screen.findByText(/must sign before the loan can be disbursed/i),
    ).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText(/code from the borrower/i), '123456')
    await userEvent.click(screen.getByRole('button', { name: 'Sign' }))
    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith('/api/loans/5/signature/verify', { code: '123456' }),
    )
  })

  it('says when the terms changed after signing', async () => {
    stubApi({ get: { '/api/loans/5/signature': { ...UNSIGNED, stale: true, pending: false } } })
    renderPage(<SignaturePanel loan={LOAN} />, { user: VIEWER })
    expect(await screen.findByText(/no longer matches the terms/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /signing code/i })).toBeNull()
  })

  it('offers a signing code while the loan waits to be paid out', async () => {
    stubApi({ get: { '/api/loans/5/signature': { ...UNSIGNED, required: false, pending: false } } })
    renderPage(<SignaturePanel loan={{ id: 5, status: 'pending' }} />, { user: OFFICER })
    expect(await screen.findByRole('button', { name: 'Text a signing code' })).toBeInTheDocument()
    expect(screen.getByText(/can be signed on paper instead/i)).toBeInTheDocument()
  })

  it('stays out of the way on a running loan nobody signed electronically', async () => {
    const { getSpy } = stubApi({
      get: { '/api/loans/5/signature': { ...UNSIGNED, required: false, pending: false } },
    })
    renderPage(<SignaturePanel loan={{ id: 5, status: 'active' }} />, { user: OFFICER })
    await waitFor(() =>
      expect(getSpy).toHaveBeenCalledWith('/api/loans/5/signature', expect.anything()),
    )
    // Let the answer land; then still nothing: no strip, and no code to text.
    await act(async () => {})
    expect(screen.queryByText(/not signed electronically/i)).toBeNull()
    expect(screen.queryByRole('button', { name: /signing code/i })).toBeNull()
  })

  it('still shows the signature on a running loan that was signed', async () => {
    stubApi({ get: { '/api/loans/5/signature': SIGNED } })
    renderPage(<SignaturePanel loan={{ id: 5, status: 'active' }} />, { user: OFFICER })
    expect(await screen.findByText('Signed electronically')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /signing code/i })).toBeNull()
  })
})
