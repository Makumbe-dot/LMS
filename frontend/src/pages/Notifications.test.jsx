import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { renderPage, stubApi } from '../test/harness.jsx'
import Notifications from './Notifications.jsx'

/**
 * The Outbox banner answers "is this going anywhere?" for administrators, so it
 * must say it in their words, not the gateway's settings; and an unconfigured
 * gateway is something to set up, not an error.
 */

const LOGGING = {
  sms_backend: 'console',
  whatsapp_backend: 'console',
  email_backend: 'console',
  sms_delivers: false,
  whatsapp_delivers: false,
  email_delivers: false,
  max_attempts: 3,
  test_recipient: '',
  test_email: '',
}

const LIVE = {
  ...LOGGING,
  sms_backend: 'twilio',
  sms_delivers: true,
  test_recipient: '0780000000',
}

const EMPTY = { count: 0, page: 1, page_size: 25, num_pages: 1, results: [] }

describe('the Outbox', () => {
  it('says plainly when messages are only logged, as a notice rather than an error', async () => {
    stubApi({ get: { '/api/notifications/gateway': LOGGING, '/api/notifications': EMPTY } })
    renderPage(<Notifications />)

    const banner = (await screen.findByText(/nothing is being delivered/i)).closest('.banner')
    expect(banner.className).toContain('warn')
    expect(banner.textContent).toMatch(/only being logged, not sent/)
    expect(banner.textContent).not.toMatch(/console|\.env|MESSAGE_/)
  })

  it('names who carries each channel, and that test mode redirects them', async () => {
    stubApi({ get: { '/api/notifications/gateway': LIVE, '/api/notifications': EMPTY } })
    renderPage(<Notifications />)

    const banner = (await screen.findByText(/delivering for real/i)).closest('.hint')
    expect(banner.textContent).toContain(
      'SMS via Twilio, WhatsApp logged only (not sent), email logged only (not sent).',
    )
    expect(banner.textContent).toMatch(/Test mode is on, so each one goes to 0780000000/)
  })

  it('queues reminders and counts them in words', async () => {
    stubApi({
      get: { '/api/notifications/gateway': LOGGING, '/api/notifications': EMPTY },
      post: {
        '/api/notifications/generate': {
          reminders_queued: 1,
          arrears_notices_queued: 2,
          promise_reminders_queued: 0,
        },
      },
    })
    renderPage(<Notifications />)

    await userEvent.click(await screen.findByRole('button', { name: 'Queue reminders' }))
    expect(await screen.findByText('Queued 1 reminder and 2 arrears notices')).toBeInTheDocument()
  })
})
