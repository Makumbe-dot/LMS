import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as api from '../lib/api.js'
import SetPassword from './SetPassword.jsx'

/**
 * The page staff choose their password on. What matters: the token is read from
 * the #fragment and wiped from the address bar, the two typed passwords must
 * agree before anything is sent, and a dead link says so instead of a form.
 */

function open(hash) {
  window.history.replaceState(null, '', `/set-password${hash}`)
  return render(<SetPassword />)
}

afterEach(() => window.history.replaceState(null, '', '/'))

describe('choosing a password from a link', () => {
  it('greets an invited user, sets the password and wipes the token from the address', async () => {
    const postSpy = vi.spyOn(api, 'post').mockImplementation(async (path) =>
      path.endsWith('/link')
        ? { username: 'chipo', full_name: 'Chipo Dube', kind: 'invite' }
        : { detail: 'Your password is set.' },
    )
    open('#tok.en-123')
    expect(await screen.findByRole('heading', { name: 'Welcome, Chipo Dube' })).toBeInTheDocument()
    expect(window.location.hash).toBe('')
    expect(postSpy).toHaveBeenCalledWith('/api/auth/password/link', { token: 'tok.en-123' })

    await userEvent.type(screen.getByLabelText('New password'), 'Kopje-Sunrise-2026')
    await userEvent.type(screen.getByLabelText('Type it again'), 'Kopje-Sunrise-2026')
    await userEvent.click(screen.getByRole('button', { name: 'Set my password' }))

    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith('/api/auth/password/set', {
        token: 'tok.en-123',
        password: 'Kopje-Sunrise-2026',
      }),
    )
    expect(await screen.findByRole('heading', { name: 'Password set' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to sign in' })).toHaveAttribute('href', '/')
  })

  it('sends nothing until the two passwords agree', async () => {
    const postSpy = vi
      .spyOn(api, 'post')
      .mockResolvedValue({ username: 'tendai', full_name: 'Tendai Moyo', kind: 'reset' })
    open('#abc')
    expect(await screen.findByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('New password'), 'Kopje-Sunrise-2026')
    await userEvent.type(screen.getByLabelText('Type it again'), 'Kopje-Sunrise-2027')
    await userEvent.click(screen.getByRole('button', { name: 'Set my password' }))

    expect(screen.getByRole('alert')).toHaveTextContent('not the same')
    expect(postSpy).toHaveBeenCalledTimes(1) // only the check
  })

  it('shows the server’s reason for a link that cannot be used', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(
      new api.ApiError('This link has already been used, or the password has been changed.', 400),
    )
    open('#used')
    expect(await screen.findByRole('alert')).toHaveTextContent('already been used')
    expect(screen.queryByLabelText('New password')).toBeNull()
  })

  it('says so when the link arrives without its token', async () => {
    const postSpy = vi.spyOn(api, 'post')
    open('')
    expect(await screen.findByRole('alert')).toHaveTextContent('not complete')
    expect(postSpy).not.toHaveBeenCalled()
  })
})
