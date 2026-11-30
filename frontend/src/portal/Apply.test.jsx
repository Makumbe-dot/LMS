import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import { queueFetch } from '../test/setup.js'
import Apply from './Apply.jsx'

/**
 * The public Apply page: it must say when the loans on offer did not load (and
 * try again), count a weekly loan's term in weeks, and ask a trader for records
 * of the trade rather than a payslip they do not have.
 */

const MUKANDO = {
  id: 11,
  name: 'Mukando Group Loan',
  currency: 'USD',
  min_amount: '50.00',
  max_amount: '500.00',
  min_term: 8,
  max_term: 26,
  frequency: 'weekly',
}

const mount = () =>
  render(
    <MemoryRouter>
      <Apply />
    </MemoryRouter>,
  )

describe('the public Apply page', () => {
  it('names the lender, says when the loans fail to load, and loads them on a retry', async () => {
    queueFetch({ status: 503 }, { body: [MUKANDO] })
    mount()

    expect(screen.getByText('Zinmad Capital')).toBeInTheDocument()
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not load the loans we offer/i)
    expect(screen.getByRole('button', { name: /send my application/i })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: /try again/i }))
    const term = await screen.findByRole('spinbutton', { name: /over how many weeks/i })
    expect(term.closest('label')).toHaveTextContent('8 to 26 weeks')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('asks a trader for records of the trade, not a payslip', async () => {
    queueFetch(
      (url) =>
        url.endsWith('/api/public/products')
          ? { ok: true, status: 200, json: async () => [MUKANDO] }
          : { ok: true, status: 201, json: async () => ({ reference: 'APP-000042' }) },
    )
    mount()

    await userEvent.type(await screen.findByRole('spinbutton', { name: /amount/i }), '200')
    await userEvent.type(screen.getByRole('spinbutton', { name: /over how many weeks/i }), '10')
    await userEvent.type(screen.getByLabelText('First name'), 'Rudo')
    await userEvent.type(screen.getByLabelText('Surname'), 'Chari')
    await userEvent.type(screen.getByLabelText('National ID'), '63-765432B63')
    await userEvent.type(screen.getByLabelText('Mobile number'), '0771234567')
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /i earn my income/i }), 'informal')
    await userEvent.type(screen.getByLabelText('Business or trade'), 'Vegetables, Mbare')
    await userEvent.click(screen.getByRole('checkbox'))
    await userEvent.click(screen.getByRole('button', { name: /send my application/i }))

    expect(await screen.findByText('APP-000042')).toBeInTheDocument()
    const thanks = screen.getByText(/one of our loan officers/i)
    expect(thanks).toHaveTextContent(/any record of your sales/)
    expect(thanks).not.toHaveTextContent(/payslip/)
  })
})
