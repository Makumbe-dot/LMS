import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import * as api from '../lib/api.js'
import { renderPage, stubApi } from '../test/harness.jsx'
import Users from './Users.jsx'

/**
 * There are no roles below administrator: the Users page is where an
 * administrator ticks what each person may do. What a bug would quietly break is
 * the save, sending the ticks it showed, and the presets, which tick several at once.
 */

const CATALOGUE = {
  rights: [
    { code: 'borrowers', label: 'Borrowers and groups', description: 'Add and edit borrowers.' },
    { code: 'approve', label: 'Approve and reject loans', description: 'Approve applications.' },
    { code: 'cash', label: 'Cash and repayments', description: 'Take repayments.' },
  ],
  presets: [
    { code: 'loan_officer', label: 'Loan officer', rights: ['borrowers', 'approve', 'cash'] },
    { code: 'teller', label: 'Teller', rights: ['cash'] },
  ],
  default_approval_limit: '2000.00',
}

const USERS = [
  { id: 1, username: 'admin', full_name: 'Admin', role: 'admin', rights: ['borrowers', 'approve', 'cash'], is_active: true },
  { id: 2, username: 'tendai', full_name: 'Tendai Moyo', role: 'user', rights: ['cash'], is_active: true },
  { id: 3, username: 'board', full_name: 'Board', role: 'user', rights: [], is_active: true },
  { id: 4, username: 'rudo', full_name: 'Rudo Banda', role: 'user', rights: ['borrowers', 'approve'], is_active: true },
]

function setUp() {
  stubApi({ get: { '/api/users/rights': CATALOGUE, '/api/users': USERS } })
  const patchSpy = vi.spyOn(api, 'patch').mockResolvedValue({})
  renderPage(<Users />)
  return { patchSpy }
}

describe('the Users page', () => {
  it('lists what each user may do instead of a role', async () => {
    setUp()
    const row = (await screen.findByText('tendai')).closest('tr')
    expect(row).toHaveTextContent('Cash and repayments')
    expect(screen.getByText('board').closest('tr')).toHaveTextContent('Read only')
    expect(screen.getByText('admin').closest('tr')).toHaveTextContent('Administrator')
  })

  it('counts several rights in the table and names them in a tooltip', async () => {
    setUp()
    const row = (await screen.findByText('rudo')).closest('tr')
    const summary = within(row).getByText('2 rights')
    expect(summary).toHaveAttribute('title', 'Borrowers and groups, Approve and reject loans')
  })

  it('shows the organisation limit as money in the approval-limit hint', async () => {
    setUp()
    await userEvent.click(await screen.findByText('rudo'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/organisation's limit of USD 2,000\.00/)).toBeInTheDocument()
  })

  it('saves the rights ticked, with no role below administrator', async () => {
    const { patchSpy } = setUp()
    await userEvent.click(await screen.findByText('tendai'))
    const dialog = await screen.findByRole('dialog')

    expect(within(dialog).getByRole('checkbox', { name: /cash and repayments/i })).toBeChecked()
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /borrowers and groups/i }))
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /cash and repayments/i }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save user' }))

    await waitFor(() => expect(patchSpy).toHaveBeenCalled())
    const [path, body] = patchSpy.mock.calls[0]
    expect(path).toBe('/api/users/2')
    expect(body.role).toBe('user')
    expect(body.rights).toEqual(['borrowers'])
  })

  it('ticks a whole preset at once, and asks for a limit once approving is ticked', async () => {
    const { patchSpy } = setUp()
    await userEvent.click(await screen.findByText('board'))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).queryByLabelText(/approval limit/i)).toBeNull()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Loan officer' }))
    const limit = within(dialog).getByLabelText(/approval limit/i)
    await userEvent.type(limit, '750')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save user' }))

    await waitFor(() => expect(patchSpy).toHaveBeenCalled())
    const body = patchSpy.mock.calls[0][1]
    expect(body.rights).toEqual(['borrowers', 'approve', 'cash'])
    expect(body.approval_limit).toBe('750')
  })

  it('adds a user without a password and shows the invitation link to pass on', async () => {
    stubApi({ get: { '/api/users/rights': CATALOGUE, '/api/users': USERS } })
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      id: 9,
      username: 'chipo',
      password_set: false,
      password_link: {
        url: 'https://lms.example.com/set-password#abc',
        kind: 'invite',
        expires_in: '3 days',
        sent: false,
        note: 'Email and SMS are not connected on this server yet, so nothing was sent.',
      },
    })
    renderPage(<Users />)
    await userEvent.click(await screen.findByRole('button', { name: 'New user' }))
    const dialog = await screen.findByRole('dialog', { name: 'New user' })
    expect(within(dialog).getByLabelText(/^Temporary password/)).toHaveValue('')
    await userEvent.type(within(dialog).getByLabelText('Username'), 'chipo')
    await userEvent.type(within(dialog).getByLabelText('Full name'), 'Chipo Dube')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save user' }))

    await waitFor(() => expect(postSpy).toHaveBeenCalled())
    const [path, body] = postSpy.mock.calls[0]
    expect(path).toBe('/api/users')
    expect(body.password ?? null).toBeNull()

    const invitation = await screen.findByRole('dialog', { name: 'Invitation for chipo' })
    expect(within(invitation).getByLabelText(/their invitation link/i)).toHaveValue(
      'https://lms.example.com/set-password#abc',
    )
    expect(within(invitation).getByRole('status')).toHaveTextContent(/not connected/)
    expect(within(invitation).getByText(/expires in 3 days/)).toBeInTheDocument()
  })

  it('sends an existing user a reset link instead of taking a password', async () => {
    stubApi({ get: { '/api/users/rights': CATALOGUE, '/api/users': USERS } })
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      url: 'https://lms.example.com/set-password#xyz',
      kind: 'reset',
      expires_in: '1 hour',
      sent: true,
      note: 'Sent by SMS to 0771000001.',
    })
    renderPage(<Users />)
    await userEvent.click(await screen.findByText('tendai'))
    const dialog = await screen.findByRole('dialog', { name: 'Edit tendai' })
    expect(within(dialog).getByLabelText(/^Set a temporary password/)).toHaveValue('')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send a password reset link' }))

    await waitFor(() => expect(postSpy).toHaveBeenCalledWith('/api/users/2/password-link'))
    const sent = await screen.findByRole('dialog', { name: 'Password link for tendai' })
    expect(within(sent).getByRole('status')).toHaveTextContent('Sent by SMS to 0771000001.')
  })

  it('adds a user with a suggested temporary password, and no invitation', async () => {
    stubApi({ get: { '/api/users/rights': CATALOGUE, '/api/users': USERS } })
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      id: 9,
      username: 'gamu',
      password_set: true,
      must_change_password: true,
    })
    renderPage(<Users />)
    await userEvent.click(await screen.findByRole('button', { name: 'New user' }))
    const dialog = await screen.findByRole('dialog', { name: 'New user' })
    await userEvent.type(within(dialog).getByLabelText('Username'), 'gamu')
    await userEvent.type(within(dialog).getByLabelText('Full name'), 'Gamu')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Suggest one' }))
    const suggested = within(dialog).getByLabelText(/^Temporary password/).value
    expect(suggested).toMatch(/^[A-Z][a-z]+-[A-Z][a-z]+-\d{4}$/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save user' }))

    await waitFor(() => expect(postSpy).toHaveBeenCalled())
    expect(postSpy.mock.calls[0][1].password).toBe(suggested)
    expect(await screen.findByText(/give them the temporary password/i)).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: /invitation/i })).toBeNull()
  })

  it('marks someone still on a temporary password', async () => {
    stubApi({
      get: {
        '/api/users/rights': CATALOGUE,
        '/api/users': [...USERS, { ...USERS[2], id: 6, username: 'sarah', must_change_password: true }],
      },
    })
    renderPage(<Users />)
    const row = (await screen.findByText('sarah')).closest('tr')
    expect(within(row).getByText('Temporary password')).toBeInTheDocument()
  })

  it('marks someone who has not chosen a password yet as invited', async () => {
    stubApi({
      get: {
        '/api/users/rights': CATALOGUE,
        '/api/users': [...USERS, { ...USERS[2], id: 5, username: 'nyasha', password_set: false }],
      },
    })
    renderPage(<Users />)
    const row = (await screen.findByText('nyasha')).closest('tr')
    expect(within(row).getByText('Invited')).toBeInTheDocument()
  })

  it('hides the ticks for an administrator, who holds every right', async () => {
    setUp()
    await userEvent.click(await screen.findByText('board'))
    const dialog = await screen.findByRole('dialog')
    await userEvent.selectOptions(within(dialog).getByLabelText('Access'), 'admin')
    expect(within(dialog).queryByRole('checkbox', { name: /cash and repayments/i })).toBeNull()
  })
})
