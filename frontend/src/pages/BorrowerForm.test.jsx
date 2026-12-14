import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { OFFICER, renderPage, stubApi } from '../test/harness.jsx'
import BorrowerForm from './BorrowerForm.jsx'

/**
 * The borrower form starts its money boxes blank rather than at "0", and the API
 * refuses a null for them, so a box left blank must still arrive as 0.
 */
describe('the New borrower form', () => {
  it('starts money blank and sends a blank as 0', async () => {
    const { postSpy } = stubApi({ post: { '/api/borrowers': { id: 9 } } })
    renderPage(<BorrowerForm />, { user: OFFICER })

    const salary = screen.getByRole('spinbutton', { name: /net monthly salary/i })
    expect(salary).toHaveValue(null)
    expect(screen.getByRole('option', { name: 'Not stated' })).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText('First name'), 'Tariro')
    await userEvent.type(screen.getByLabelText('Last name'), 'Dube')
    // The guarantor section repeats these labels; the borrower's come first.
    await userEvent.type(screen.getAllByLabelText('National ID')[0], '63-222222D63')
    await userEvent.type(screen.getAllByLabelText('Phone')[0], '0773000222')
    await userEvent.click(screen.getByRole('button', { name: 'Save borrower' }))

    await waitFor(() => expect(postSpy).toHaveBeenCalled())
    const [path, body] = postSpy.mock.calls[0]
    expect(path).toBe('/api/borrowers')
    expect(body).toMatchObject({
      net_salary: '0',
      monthly_sales: '0',
      monthly_cost_of_sales: '0',
      gender: null,
      email: null,
      guarantors: [],
    })
  })
})
