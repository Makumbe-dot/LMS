import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

import { device, install, iosBrowser, useInstallStatus } from '../lib/install.js'
import Icon from './Icons.jsx'
import Modal from './Modal.jsx'

/* "Install the app": the link, and the dialog it opens.

   Where the browser will install at a click (Chrome and Edge, on a computer or
   an Android phone) the dialog has one button. Where it will not (an iPhone,
   Safari on a Mac) it names the steps in the browser's own menu, because that
   is the only way in. Either way it also says how to get the app onto the other
   kind of device: a code to scan from a computer, the address to type from a
   phone. Inside the installed app the link is not shown at all.

   An iPhone gives a page no way to install itself and no word back when it has
   been added, so its steps have to match the buttons actually on the screen:
   they are drawn beside their names, and differ by browser (see iosBrowser). */

/** A browser button as it looks on the phone, set in the line of text. */
const glyph = (name) => (
  <span className="install-key">
    <Icon name={name} size={15} />
  </span>
)

const ADD_TO_HOME_SCREEN = (
  <>
    Scroll down the list and tap <strong>Add to Home Screen</strong>.
  </>
)

const IOS_STEPS = {
  'safari-26': [
    <>
      Tap the three dots {glyph('more')} beside the address bar, at the foot of the screen, then
      tap <strong>Share</strong>. If Safari shows a Share button {glyph('share')} there instead,
      tap that.
    </>,
    ADD_TO_HOME_SCREEN,
    <>
      Leave <strong>Open as Web App</strong> switched on and tap <strong>Add</strong>.
    </>,
  ],
  safari: [
    <>
      Tap the <strong>Share</strong> button {glyph('share')}, a square with an arrow pointing up,
      at the foot of the screen.
    </>,
    ADD_TO_HOME_SCREEN,
    <>
      Tap <strong>Add</strong>.
    </>,
  ],
  chrome: [
    <>
      Tap the <strong>Share</strong> button {glyph('share')}, a square with an arrow pointing up,
      at the right-hand end of the address bar at the top of the screen.
    </>,
    ADD_TO_HOME_SCREEN,
    <>
      Tap <strong>Add</strong>.
    </>,
  ],
}

const STEPS = {
  android: [
    <>
      Tap the <strong>⋮</strong> menu at the top of the browser.
    </>,
    <>
      Tap <strong>Add to Home screen</strong>, or <strong>Install app</strong> if your phone shows
      that instead.
    </>,
    <>
      Tap <strong>Install</strong>.
    </>,
  ],
  'mac-safari': [
    <>
      In the menu bar at the top of the screen choose <strong>File</strong>, then{' '}
      <strong>Add to Dock</strong>.
    </>,
    <>
      Click <strong>Add</strong>.
    </>,
  ],
  desktop: [
    <>
      Click the install icon at the right-hand end of the address bar: a screen with an arrow
      pointing down.
    </>,
    <>
      If it is not there, open the browser&rsquo;s menu (<strong>⋮</strong> in Chrome,{' '}
      <strong>⋯</strong> in Edge). In Chrome choose <strong>Cast, save and share</strong>, then{' '}
      <strong>Install page as app</strong>; in Edge choose <strong>Apps</strong>, then{' '}
      <strong>Install this site as an app</strong>.
    </>,
    <>
      Click <strong>Install</strong>.
    </>,
  ],
}

function Installed({ mobile }) {
  return (
    <p className="install-done" role="status">
      <Icon name="check" size={16} />
      <span>
        Installed. From now on, open it from its icon{' '}
        {mobile
          ? 'on your home screen or among your apps.'
          : 'on the desktop, the taskbar or the Start menu.'}
      </span>
    </p>
  )
}

/** What to do on the device in hand: one button, or the browser's own steps. */
function ThisDevice({ status, kind, mobile, address }) {
  const [busy, setBusy] = useState(false)

  if (status === 'app' || status === 'done') return <Installed mobile={mobile} />

  if (status === 'ready') {
    return (
      <>
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            try {
              await install()
            } finally {
              setBusy(false)
            }
          }}
        >
          <Icon name="download" size={16} /> Install
        </button>
        <p className="muted install-note">Your browser will ask you to confirm.</p>
      </>
    )
  }

  // Browsers install only from an https address (or from this computer itself).
  if (window.isSecureContext === false) {
    return (
      <p className="muted">
        This address starts with <code>http://</code>, and browsers only install from a secure
        one. Open the <code>https://</code> address and choose Install the app again.
      </p>
    )
  }

  if (kind === 'firefox') {
    return (
      <p className="muted">
        Firefox cannot install a site as an app. Open this address in Chrome or Edge and choose
        Install the app there: <span className="install-address">{address}</span>
      </p>
    )
  }

  if (kind === 'ios') {
    const browser = iosBrowser()
    return (
      <>
        <ol className="install-steps">
          {IOS_STEPS[browser].map((step, i) => (
            <li key={i}>{step}</li>
          ))}
        </ol>
        {browser === 'safari-26' ? (
          <p className="muted install-note">
            If the bar has shrunk to just the address, tap it or scroll up a little to bring its
            buttons back.
          </p>
        ) : null}
        <p className="muted install-note">
          The phone does not say when it is done. Look for the Zinmad icon on your home screen,
          open it from there and sign in once more: the app keeps its own sign-in.
        </p>
      </>
    )
  }

  return (
    <ol className="install-steps">
      {STEPS[kind].map((step, i) => (
        <li key={i}>{step}</li>
      ))}
    </ol>
  )
}

/** From a computer, the way onto a phone: a code for its camera. */
function OnAPhone({ address }) {
  const [qr, setQr] = useState('')

  useEffect(() => {
    let live = true
    // Fetched when the dialog opens: the sign-in page should not carry it.
    import('qrcode')
      .then(({ default: QRCode }) => QRCode.toDataURL(address, { margin: 1, width: 148 }))
      .then((url) => live && setQr(url))
      .catch(() => {}) // the address below still works without the picture
    return () => {
      live = false
    }
  }, [address])

  return (
    <div className="install-phone">
      {qr ? (
        <img
          className="install-qr"
          src={qr}
          alt="A code for your phone's camera, holding this address"
          width={148}
          height={148}
        />
      ) : null}
      <div>
        <p>
          Point the phone&rsquo;s camera at this code and open the link it shows. Then tap{' '}
          <strong>Install the app</strong> under the sign-in form.
        </p>
        <p className="muted">
          Or type the address into the phone&rsquo;s browser:
          <br />
          <span className="install-address">{address}</span>
        </p>
      </div>
    </div>
  )
}

export function InstallDialog({ portal = false, onClose }) {
  const status = useInstallStatus()
  const kind = device()
  const mobile = kind === 'ios' || kind === 'android'
  const address = `${window.location.origin}${portal ? '/portal' : '/'}`

  // On the body, wherever the link that opened it sits: the top bar would box the
  // dialog in (its backdrop-filter holds `position: fixed`), and the sign-in
  // page's small grey hint text would be passed down to the steps.
  return createPortal(
    <Modal title="Install the app" onClose={onClose} narrow>
      <p className="install-lead">
        {portal
          ? 'Open My loans from its own icon, like any other app. You sign in the same way, and it still needs an internet connection.'
          : 'Open the system from its own icon, in its own window, like any other app. It is the same system with the same sign-in, and it still needs an internet connection.'}
      </p>

      <section className="install-part" aria-labelledby="install-here">
        <h4 id="install-here">{mobile ? 'On this phone or tablet' : 'On this computer'}</h4>
        <ThisDevice status={status} kind={kind} mobile={mobile} address={address} />
      </section>

      {mobile ? (
        <section className="install-part" aria-labelledby="install-there">
          <h4 id="install-there">On a computer</h4>
          <p>
            Open <span className="install-address">{address}</span> in Chrome or Edge and choose{' '}
            <strong>Install the app</strong> under the sign-in form.
          </p>
        </section>
      ) : (
        <section className="install-part" aria-labelledby="install-there">
          <h4 id="install-there">On your phone</h4>
          <OnAPhone address={address} />
        </section>
      )}
    </Modal>,
    document.body,
  )
}

/** The link under a sign-in form. Nothing at all inside the installed app. */
export default function InstallLink({ portal = false }) {
  const status = useInstallStatus()
  const [open, setOpen] = useState(false)

  return (
    <>
      {status === 'app' ? null : (
        <button type="button" className="btn-link install-link" onClick={() => setOpen(true)}>
          <Icon name="download" size={14} /> Install the app
        </button>
      )}
      {open ? <InstallDialog portal={portal} onClose={() => setOpen(false)} /> : null}
    </>
  )
}
