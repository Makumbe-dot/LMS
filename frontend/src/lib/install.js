/* Installing the system as an app (the manifests come from vite-app-manifest.js).

   Chrome and Edge, on a computer or an Android phone, tell the page when they
   are willing to install it and hand over a prompt the page may show once, from
   a click. That can happen before any component exists, so it is caught here,
   when the module loads. Safari and Firefox never say: there the person follows
   steps in the browser's own menu, and all the page can do is name them.

   The state a component reads is one word:

     app      this window is the installed app; there is nothing to offer
     ready    the browser has handed over its prompt
     done     installed a moment ago, from this page
     manual   no prompt (Safari, Firefox, or Chrome keeping its own counsel) */
import { useSyncExternalStore } from 'react'

let offer = null
let installedHere = false
const listeners = new Set()
const changed = () => listeners.forEach((listener) => listener())

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    // Android would otherwise slide its own banner over the foot of the page.
    event.preventDefault()
    offer = event
    changed()
  })
  window.addEventListener('appinstalled', () => {
    offer = null
    installedHere = true
    changed()
  })
}

function runningAsApp() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    window.navigator.standalone === true // an iPhone's home-screen app
  )
}

export function installStatus() {
  if (runningAsApp()) return 'app'
  if (installedHere) return 'done'
  return offer ? 'ready' : 'manual'
}

function subscribe(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useInstallStatus() {
  return useSyncExternalStore(subscribe, installStatus)
}

/** Show the browser's own "Install?" box. Resolves to 'accepted', 'dismissed' or 'unavailable'. */
export async function install() {
  if (!offer) return 'unavailable'
  const event = offer
  offer = null // a prompt can be shown once; the browser sends another if it will ask again
  changed()
  event.prompt()
  const { outcome } = await event.userChoice
  if (outcome === 'accepted') {
    installedHere = true
    changed()
  }
  return outcome
}

/** Which set of steps to show: 'ios', 'android', 'mac-safari', 'firefox' or 'desktop'. */
export function device(nav = window.navigator) {
  const ua = nav.userAgent || ''
  // An iPad says it is a Mac; a Mac has no touch screen.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1)) return 'ios'
  if (/Android/.test(ua)) return 'android'
  if (/Firefox/.test(ua)) return 'firefox'
  if (/Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua)) return 'mac-safari'
  return 'desktop'
}

/**
 * On an iPhone or iPad, whose menus the steps should describe. Apple moved
 * Share in Safari 26: on a phone it is behind the three dots beside the address
 * bar, where every earlier Safari had a Share button of its own.
 *
 *   safari-26   Safari 26 or later
 *   safari      an earlier Safari (and any browser that does not say otherwise)
 *   chrome      Chrome, whose Share button is in the address bar at the top
 */
export function iosBrowser(nav = window.navigator) {
  const ua = nav.userAgent || ''
  if (/CriOS/.test(ua)) return 'chrome'
  // Safari freezes the iOS number it reports; its own version is the true one.
  const version = Number(/Version\/(\d+)/.exec(ua)?.[1])
  return version >= 26 ? 'safari-26' : 'safari'
}

export const isBorrowerPage = (pathname) =>
  pathname === '/apply' || pathname === '/portal' || pathname.startsWith('/portal/')

/**
 * Point the page at the app it belongs to. A borrower who installs from the
 * portal (or from the application form) gets "My loans", which opens at the
 * portal; everyone else gets the staff system. Called whenever the address
 * changes, because moving between the two does not reload the page.
 */
export function chooseApp(pathname) {
  const borrower = isBorrowerPage(pathname)
  for (const element of document.head.querySelectorAll('[data-portal]')) {
    const attribute = element.tagName === 'LINK' ? 'href' : 'content'
    element.dataset.staff ??= element.getAttribute(attribute)
    const value = borrower ? element.dataset.portal : element.dataset.staff
    if (element.getAttribute(attribute) !== value) element.setAttribute(attribute, value)
  }
}

/** For tests: forget whatever the browser has said so far. */
export function forgetInstall() {
  offer = null
  installedHere = false
  changed()
}
