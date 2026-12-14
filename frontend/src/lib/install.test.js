import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { chooseApp, device, forgetInstall, install, installStatus, iosBrowser } from './install.js'

/** What Chrome sends a page it is willing to install. */
function browserOffersToInstall(outcome = 'accepted') {
  const event = new Event('beforeinstallprompt', { cancelable: true })
  event.prompt = vi.fn()
  event.userChoice = Promise.resolve({ outcome })
  window.dispatchEvent(event)
  return event
}

beforeEach(() => forgetInstall())

describe('whether the app can be installed', () => {
  it('has only the manual steps to offer until the browser says otherwise', () => {
    expect(installStatus()).toBe('manual')
  })

  it('is ready once the browser hands over its prompt, and keeps the banner away', () => {
    const event = browserOffersToInstall()
    expect(event.defaultPrevented).toBe(true)
    expect(installStatus()).toBe('ready')
  })

  it('shows the prompt once and remembers a yes', async () => {
    const event = browserOffersToInstall('accepted')
    await expect(install()).resolves.toBe('accepted')
    expect(event.prompt).toHaveBeenCalledTimes(1)
    expect(installStatus()).toBe('done')
    // The prompt is spent: a second click has nothing to show.
    await expect(install()).resolves.toBe('unavailable')
  })

  it('goes back to the manual steps after a no', async () => {
    browserOffersToInstall('dismissed')
    await expect(install()).resolves.toBe('dismissed')
    expect(installStatus()).toBe('manual')
  })

  it('hears of an install made from the browser’s own menu', () => {
    window.dispatchEvent(new Event('appinstalled'))
    expect(installStatus()).toBe('done')
  })

  describe('inside the installed app', () => {
    const matchMedia = window.matchMedia
    afterEach(() => {
      window.matchMedia = matchMedia
    })

    it('has nothing to offer', () => {
      window.matchMedia = (query) => ({ matches: query === '(display-mode: standalone)' })
      browserOffersToInstall()
      expect(installStatus()).toBe('app')
    })
  })
})

describe('which steps to show', () => {
  const on = (userAgent, maxTouchPoints = 0) => device({ userAgent, maxTouchPoints })

  it('tells the devices apart', () => {
    expect(on('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1')).toBe('ios')
    // An iPad announces itself as a Mac; the touch screen gives it away.
    expect(on('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15', 5)).toBe('ios')
    expect(on('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/18.0 Safari/605.1.15')).toBe('mac-safari')
    expect(on('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/142.0.0.0 Safari/537.36')).toBe('desktop')
    expect(on('Mozilla/5.0 (Linux; Android 14; SM-A155F) Chrome/142.0.0.0 Mobile Safari/537.36')).toBe('android')
    expect(on('Mozilla/5.0 (Android 14; Mobile; rv:144.0) Gecko/144.0 Firefox/144.0')).toBe('android')
    expect(on('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:144.0) Gecko/20100101 Firefox/144.0')).toBe('firefox')
    expect(on('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0')).toBe('desktop')
  })

  it('tells an iPhone’s browsers apart, because their Share buttons are in different places', () => {
    const iphone = (rest) =>
      iosBrowser({ userAgent: `Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${rest}` })

    // Safari 26 still calls the system "18_7": only its own version tells.
    expect(iphone('Version/26.6.1 Mobile/15E148 Safari/604.1')).toBe('safari-26')
    expect(iphone('Version/27.0 Mobile/15E148 Safari/604.1')).toBe('safari-26')
    expect(iphone('Version/18.6 Mobile/15E148 Safari/604.1')).toBe('safari')
    expect(iphone('CriOS/142.0.7444.77 Mobile/15E148 Safari/604.1')).toBe('chrome')
    // A browser that gives no version gets the steps every earlier Safari had.
    expect(iphone('Mobile/15E148')).toBe('safari')
  })
})

describe('which app a page installs as', () => {
  let link
  let title

  beforeEach(() => {
    // As vite-app-manifest.js writes them into index.html.
    link = document.createElement('link')
    link.rel = 'manifest'
    link.setAttribute('href', '/assets/app.11111111.json')
    link.dataset.portal = '/assets/app-portal.22222222.json'
    title = document.createElement('meta')
    title.name = 'apple-mobile-web-app-title'
    title.content = 'Zinmad LMS'
    title.dataset.portal = 'My loans'
    document.head.append(link, title)
  })

  afterEach(() => {
    link.remove()
    title.remove()
  })

  it('is the staff system everywhere but the borrower pages', () => {
    chooseApp('/dashboard')
    expect(link.getAttribute('href')).toBe('/assets/app.11111111.json')
    // A staff page whose address merely starts the same way.
    chooseApp('/portal-requests')
    expect(link.getAttribute('href')).toBe('/assets/app.11111111.json')
    expect(title.content).toBe('Zinmad LMS')
  })

  it('is My loans on the portal and the application form, and changes back', () => {
    for (const path of ['/portal', '/portal/loans/7', '/apply']) {
      chooseApp(path)
      expect(link.getAttribute('href')).toBe('/assets/app-portal.22222222.json')
      expect(title.content).toBe('My loans')
    }
    chooseApp('/')
    expect(link.getAttribute('href')).toBe('/assets/app.11111111.json')
    expect(title.content).toBe('Zinmad LMS')
  })
})
