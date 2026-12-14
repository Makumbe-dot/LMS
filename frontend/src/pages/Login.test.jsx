import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { renderPage, stubApi } from '../test/harness.jsx'
import Login from './Login.jsx'

describe('forgot your password', () => {
  beforeEach(() => {
    // The page asks /api/health whether to list the demo logins.
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ demo_logins: false }) }))
  })

  it('asks for a reset link with what was typed and shows the server’s answer', async () => {
    const answer =
      'If that matches an account with an email address or phone number on file, a link is on its way.'
    const { postSpy } = stubApi({ post: { '/api/auth/password/forgot': { detail: answer } } })
    renderPage(<Login />, { user: null })

    await userEvent.type(screen.getByLabelText('Username'), 'tendai')
    await userEvent.click(screen.getByRole('button', { name: 'Forgot your password?' }))
    // What was already typed carries over.
    expect(screen.getByLabelText('Username or email')).toHaveValue('tendai')
    await userEvent.click(screen.getByRole('button', { name: 'Send me a link' }))

    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith('/api/auth/password/forgot', { identifier: 'tendai' }),
    )
    expect(await screen.findByText(answer)).toHaveAttribute('role', 'status')

    await userEvent.click(screen.getByRole('button', { name: 'Back to sign in' }))
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
  })
})
