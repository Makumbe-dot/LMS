import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import * as api from '../lib/api.js'
import { AuthContext } from '../lib/auth.jsx'
import ChangeTemporaryPassword from './ChangeTemporaryPassword.jsx'

/**
 * The screen someone on a temporary password sees instead of the system. What
 * matters: the two new passwords must agree before anything is sent, a success
 * keeps the fresh tokens and lets them in, and a refusal is shown, not swallowed.
 */

const GAMU = { id: 7, username: 'gamu@zinmad.co.zw', full_name: 'Gamu', must_change_password: true }

function show() {
  const auth = { user: GAMU, updateUser: vi.fn(), signOut: vi.fn() }
  render(
    <AuthContext.Provider value={auth}>
      <ChangeTemporaryPassword />
    </AuthContext.Provider>,
  )
  return auth
}

async function fill(current, next, again) {
  await userEvent.type(screen.getByLabelText('Temporary password'), current)
  await userEvent.type(screen.getByLabelText('New password'), next)
  await userEvent.type(screen.getByLabelText('Type it again'), again)
  await userEvent.click(screen.getByRole('button', { name: 'Set my password' }))
}

describe('changing a temporary password', () => {
  it('changes it, keeps the new session and lets them in', async () => {
    const fresh = { access_token: 'a2', refresh_token: 'r2', user: { ...GAMU, must_change_password: false } }
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue(fresh)
    const tokensSpy = vi.spyOn(api, 'setTokens').mockImplementation(() => {})
    const auth = show()
    expect(screen.getByRole('heading', { name: 'Welcome, Gamu' })).toBeInTheDocument()

    await fill('Cedar-Pebble-4827', 'Kopje-Sunrise-2026', 'Kopje-Sunrise-2026')

    await waitFor(() =>
      expect(postSpy).toHaveBeenCalledWith('/api/auth/change-password', {
        current_password: 'Cedar-Pebble-4827',
        new_password: 'Kopje-Sunrise-2026',
      }),
    )
    expect(tokensSpy).toHaveBeenCalledWith(fresh)
    expect(auth.updateUser).toHaveBeenCalledWith(fresh.user)
  })

  it('sends nothing until the two new passwords agree', async () => {
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({})
    show()
    await fill('Cedar-Pebble-4827', 'Kopje-Sunrise-2026', 'Kopje-Sunrise-2025')
    expect(await screen.findByRole('alert')).toHaveTextContent('not the same')
    expect(postSpy).not.toHaveBeenCalled()
  })

  it('shows why the server refused it', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new Error('Your current password is not correct'))
    const auth = show()
    await fill('wrong-one-123', 'Kopje-Sunrise-2026', 'Kopje-Sunrise-2026')
    expect(await screen.findByRole('alert')).toHaveTextContent('current password is not correct')
    expect(auth.updateUser).not.toHaveBeenCalled()
  })

  it('can sign out instead', async () => {
    const auth = show()
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(auth.signOut).toHaveBeenCalled()
  })
})
