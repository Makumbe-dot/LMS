import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { renderPage, stubApi } from '../test/harness.jsx'
import BulkMessages from './BulkMessages.jsx'

describe('the bulk message page', () => {
  it('says how many borrowers it reaches, in words', async () => {
    stubApi({
      get: {
        '/api/communications/campaigns': { campaigns: [], audiences: { active: 'Active borrowers' }, placeholders: {} },
        '/api/products': [],
        '/api/notifications/gateway': { test_recipient: '' },
      },
      post: {
        '/api/communications/campaigns/preview': {
          total: 1, skipped: 0, sms: 1, whatsapp: 0, email: 0, samples: [],
        },
      },
    })
    renderPage(<BulkMessages />)

    expect(await screen.findByText('1 borrower')).toBeInTheDocument()
    expect(screen.getByText('No bulk messages yet')).toBeInTheDocument()
  })
})
