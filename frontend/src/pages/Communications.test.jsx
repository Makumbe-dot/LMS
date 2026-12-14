import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { renderPage, stubApi } from '../test/harness.jsx'
import { CommunicationsOverview, CommunicationsWording } from './Communications.jsx'

const GATEWAY = {
  sms_backend: 'console',
  whatsapp_backend: 'console',
  email_backend: 'console',
  sms_delivers: false,
  whatsapp_delivers: false,
  email_delivers: false,
  test_recipient: '0780000000',
  test_email: '',
}

const OVERVIEW = {
  days: 30,
  channels: { sms: { sent: 4, failed: 0 }, whatsapp: {}, email: {} },
  queued: 2,
  failed_recently: 0,
  fell_back_to_sms: 0,
  preference: { sms: 40, whatsapp: 0, email: 0 },
  borrowers_with_email: 40,
  borrowers: 40,
  last_daily_run: null,
  gateway: GATEWAY,
  rules: { auto_send: true, send_immediately: true },
}

describe('the Communications overview', () => {
  it('says which figures cover which window', async () => {
    stubApi({ get: { '/api/communications/overview': OVERVIEW } })
    renderPage(<CommunicationsOverview />)
    expect(
      await screen.findByText(/last 30 days, except failures: those are the last 7/),
    ).toBeInTheDocument()
  })

  it('treats channels still to set up as a notice, in plain words', async () => {
    stubApi({ get: { '/api/communications/overview': OVERVIEW } })
    renderPage(<CommunicationsOverview />)

    const notice = (await screen.findByText(/nothing is reaching borrowers yet/i)).closest('.banner')
    expect(notice.className).toContain('warn')
    expect(within(notice).getByRole('link', { name: /set up a channel/i })).toBeInTheDocument()

    const testMode = screen.getByText(/test mode is on/i).closest('.hint')
    expect(testMode.textContent).not.toMatch(/MESSAGE_TEST_RECIPIENT|\.env/)
  })

  it('writes the email channel lower case mid-sentence', async () => {
    stubApi({ get: { '/api/communications/overview': OVERVIEW } })
    renderPage(<CommunicationsOverview />)
    expect(await screen.findByText(/0 borrowers prefer email · 40 of 40 have an address/)).toBeInTheDocument()
  })
})

describe('the message wording', () => {
  const TEMPLATES = [
    {
      kind: 'welcome',
      label: 'Payout confirmation',
      template: '',
      default:
        'Dear {first_name}, your loan {loan_no} of {amount} has been paid out. Your first instalment of {instalment} is due on {due_date}. Thank you.',
      placeholders: [{ name: 'instalment', about: 'The first instalment' }],
    },
    {
      kind: 'portal_code',
      label: 'Borrower portal sign-in code',
      template: '',
      default: '{institution}: your sign-in code is {code}. It expires in {minutes} minutes. Never share it.',
      placeholders: [{ name: 'code', about: 'The one-time code' }],
    },
  ]

  it('previews every placeholder filled in, with the organisation’s own name', async () => {
    stubApi({ get: { '/api/message-templates': TEMPLATES } })
    renderPage(<CommunicationsWording />)

    const payout = await screen.findByLabelText('Payout confirmation preview')
    expect(payout.textContent).not.toMatch(/\{/)
    expect(payout.textContent).toMatch(/of USD 1,000.00 has been paid out/)
    expect(payout.textContent).toMatch(/first instalment of USD 197.02/)

    const code = screen.getByLabelText('Borrower portal sign-in code preview')
    expect(code.textContent).toMatch(/^Test Microfinance: your sign-in code/)
  })

  it('counts the message as the borrower gets it, not with its braces', async () => {
    stubApi({ get: { '/api/message-templates': TEMPLATES } })
    renderPage(<CommunicationsWording />)

    const code = await screen.findByLabelText('Borrower portal sign-in code preview')
    expect(screen.getByText(`${code.textContent.length} characters · one SMS`)).toBeInTheDocument()
  })
})
