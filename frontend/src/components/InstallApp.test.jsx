import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { forgetInstall } from '../lib/install.js'
import InstallLink from './InstallApp.jsx'

// jsdom has no canvas to draw a code on.
vi.mock('qrcode', () => ({
  default: { toDataURL: vi.fn(async () => 'data:image/png;base64,AAAA') },
}))

function browserOffersToInstall(outcome = 'accepted') {
  const event = new Event('beforeinstallprompt', { cancelable: true })
  event.prompt = vi.fn()
  event.userChoice = Promise.resolve({ outcome })
  window.dispatchEvent(event)
  return event
}

function useBrowser(userAgent) {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(userAgent)
}

const open = () => userEvent.click(screen.getByRole('button', { name: 'Install the app' }))

beforeEach(() => forgetInstall())

describe('Install the app', () => {
  it('installs at one click where the browser offers to', async () => {
    const event = browserOffersToInstall('accepted')
    render(<InstallLink />)
    await open()

    const here = screen.getByRole('region', { name: 'On this computer' })
    await userEvent.click(within(here).getByRole('button', { name: 'Install' }))

    expect(event.prompt).toHaveBeenCalledTimes(1)
    expect(await within(here).findByRole('status')).toHaveTextContent(
      'Installed. From now on, open it from its icon on the desktop, the taskbar or the Start menu.',
    )
  })

  it('names the browser’s own steps where it does not', async () => {
    render(<InstallLink />)
    await open()

    const here = screen.getByRole('region', { name: 'On this computer' })
    expect(within(here).queryByRole('button', { name: 'Install' })).toBeNull()
    expect(within(here).getAllByRole('listitem')).toHaveLength(3)
    expect(here).toHaveTextContent('Install this site as an app')
  })

  it('gives a computer a code for the phone’s camera, holding the address', async () => {
    render(<InstallLink />)
    await open()

    const phone = screen.getByRole('region', { name: 'On your phone' })
    expect(await within(phone).findByRole('img', { name: /code for your phone/i })).toBeInTheDocument()
    expect(phone).toHaveTextContent(`${window.location.origin}/`)
  })

  it('walks an iPhone through Add to Home Screen, and names the address for a computer', async () => {
    useBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1')
    render(<InstallLink />)
    await open()

    const here = screen.getByRole('region', { name: 'On this phone or tablet' })
    const [first, second, third] = within(here).getAllByRole('listitem')
    expect(first).toHaveTextContent('Tap the Share button , a square with an arrow pointing up, at the foot of the screen.')
    expect(second).toHaveTextContent('Add to Home Screen')
    expect(third).toHaveTextContent('Tap Add.')
    // An iPhone says nothing when it has added the app, so the dialog says where to look.
    expect(here).toHaveTextContent('Look for the Zinmad icon on your home screen')
    expect(screen.getByRole('region', { name: 'On a computer' })).toHaveTextContent(
      window.location.origin,
    )
    expect(screen.queryByRole('img')).toBeNull()
  })

  it('sends Safari 26 to the three dots, which is where its Share now is', async () => {
    // As an iPhone on iOS 26 really reports itself: the iOS number frozen at 18.
    useBrowser(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6.1 Mobile/15E148 Safari/604.1',
    )
    render(<InstallLink />)
    await open()

    const here = screen.getByRole('region', { name: 'On this phone or tablet' })
    const [first, second, third] = within(here).getAllByRole('listitem')
    expect(first).toHaveTextContent(/^Tap the three dots beside the address bar, at the foot of the screen, then tap Share\./)
    expect(second).toHaveTextContent('Add to Home Screen')
    expect(third).toHaveTextContent('Leave Open as Web App switched on and tap Add.')
    // Scrolling down to the link shrinks Safari's bar and hides the dots.
    expect(here).toHaveTextContent('If the bar has shrunk to just the address')
  })

  it('points Chrome on an iPhone at the top of the screen', async () => {
    useBrowser(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/142.0.7444.77 Mobile/15E148 Safari/604.1',
    )
    render(<InstallLink />)
    await open()

    const here = screen.getByRole('region', { name: 'On this phone or tablet' })
    expect(within(here).getAllByRole('listitem')[0]).toHaveTextContent('at the top of the screen')
    expect(here).not.toHaveTextContent('three dots')
  })

  it('sends a borrower to the portal, not the staff sign-in', async () => {
    render(<InstallLink portal />)
    await open()

    expect(screen.getByRole('dialog', { name: 'Install the app' })).toHaveTextContent(/Open My loans/)
    expect(screen.getByRole('region', { name: 'On your phone' })).toHaveTextContent(
      `${window.location.origin}/portal`,
    )
  })

  it('opens on the page itself, not inside whatever holds the link', async () => {
    // Inside the top bar it was cut off; inside the sign-in hint it went small and grey.
    const { container } = render(<InstallLink />)
    await open()
    expect(container).not.toContainElement(screen.getByRole('dialog'))
  })

  it('closes', async () => {
    render(<InstallLink />)
    await open()
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  describe('inside the installed app', () => {
    const matchMedia = window.matchMedia
    afterEach(() => {
      window.matchMedia = matchMedia
    })

    it('is not offered', () => {
      window.matchMedia = (query) => ({ matches: query === '(display-mode: standalone)' })
      const { container } = render(<InstallLink />)
      expect(container).toBeEmptyDOMElement()
    })
  })
})
