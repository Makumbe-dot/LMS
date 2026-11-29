import { useEffect, useState } from 'react'

import { LogoFull, LogoMark, Swoosh } from '../brand/Brand.jsx'
import Icon from '../components/Icons.jsx'
import InstallLink from '../components/InstallApp.jsx'
import { post } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'

/**
 * The sign-in page: a panel that turns through what the system does, and the
 * form beside it. Below 900px the panel becomes a short banner above the form.
 *
 * Each slide has its own animated scene, and looks for a photograph at
 * /login/slide-N.jpg (frontend/public/login/). None ships with the code, because
 * a stock photo needs a licence; until one is dropped in, the slide shows its
 * scene alone, which is a finished look on its own, not a placeholder.
 */
const SLIDES = [
  {
    tag: 'Built for microfinance',
    title: 'Lending that keeps its own books.',
    body: 'Quote, approve, disburse and collect, while the ledger, arrears and provisions keep up on their own.',
    scene: 'dawn',
    points: [
      { icon: 'loans', title: 'Salary and group loans', sub: 'Monthly, fortnightly or weekly' },
      { icon: 'book', title: 'A ledger that keeps itself', sub: 'Every movement posted, every month reconciled' },
      { icon: 'shield', title: 'IFRS 9 staging and provisions', sub: 'With a trial balance that always balances' },
    ],
  },
  {
    tag: 'Collections',
    title: 'Every payment, placed.',
    body: 'Cash at the till, payroll deductions, bank transfers and mobile money all land on the right instalment, oldest first.',
    scene: 'tide',
    points: [
      { icon: 'till', title: 'Teller tills', sub: 'Counted against what the system recorded' },
      { icon: 'scale', title: 'Bank reconciliation', sub: 'Statement lines matched to the ledger' },
      { icon: 'message', title: 'Reminders and receipts', sub: 'SMS and email from the outbox' },
    ],
  },
  {
    tag: 'Control',
    title: 'Four eyes on every dollar.',
    body: 'Maker-checker approvals, journals that pass through a second pair of hands, and months that close in order.',
    scene: 'ember',
    points: [
      { icon: 'userCog', title: 'Maker-checker', sub: 'Nobody approves their own loan' },
      { icon: 'lock', title: 'Period close', sub: 'A signed-off month stays signed off' },
      { icon: 'history', title: 'An audit trail', sub: 'Who did what, and when' },
    ],
  },
  {
    tag: 'Fair to borrowers',
    title: 'Clear costs, humane rules.',
    body: 'The APR and every fee on the agreement, due dates that step over holidays, and a credit bureau check on the file.',
    scene: 'meadow',
    points: [
      { icon: 'percent', title: 'The APR, fees included', sub: 'On the quote and the agreement' },
      { icon: 'calendar', title: 'A holiday calendar', sub: 'Nothing falls due on a closed day' },
      { icon: 'coins', title: 'More than one currency', sub: 'Loans in local currency, books in USD' },
    ],
  },
]

const SLIDE_MS = 3000
const photo = (n) => `${import.meta.env.BASE_URL}login/slide-${n}.jpg`

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(
    () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
  )
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!query) return undefined
    const onChange = () => setReduced(query.matches)
    query.addEventListener?.('change', onChange)
    return () => query.removeEventListener?.('change', onChange)
  }, [])
  return reduced
}

/** The slideshow panel: one slide showing, the next fading in every few seconds,
 * over a background that never stops moving. It does not pause under the mouse:
 * the panel is half the screen, so the pointer is often there and the page looked
 * stuck. Shared with the pages where staff choose their password. */
export function Slideshow() {
  const [index, setIndex] = useState(0)
  const [photos, setPhotos] = useState({})
  const reduced = usePrefersReducedMotion()

  useEffect(() => {
    if (reduced) return undefined
    const timer = setInterval(() => setIndex((i) => (i + 1) % SLIDES.length), SLIDE_MS)
    return () => clearInterval(timer)
  }, [reduced, index])

  const slide = SLIDES[index]

  return (
    <aside
      className={`login-panel${reduced ? ' still' : ''}`}
      aria-label="About the system"
    >
      {SLIDES.map((s, i) => (
        <div
          key={s.tag}
          className={`login-scene scene-${s.scene}${i === index ? ' is-active' : ''}`}
          aria-hidden="true"
        >
          {photos[i] !== false ? (
            <img
              className="login-photo"
              src={photo(i + 1)}
              alt=""
              onLoad={() => setPhotos((p) => ({ ...p, [i]: true }))}
              onError={() => setPhotos((p) => ({ ...p, [i]: false }))}
            />
          ) : null}
          <span className="login-orb orb-1" />
          <span className="login-orb orb-2" />
          <span className="login-swoosh swoosh-1">
            <Swoosh width={380} />
          </span>
          <span className="login-swoosh swoosh-2">
            <Swoosh width={190} />
          </span>
          <span className="login-swoosh swoosh-3">
            <Swoosh width={110} />
          </span>
        </div>
      ))}

      <div className="login-brand">
        <LogoMark height={30} />
        <span>Loan Management System</span>
      </div>

      <div className="login-story" key={slide.tag}>
        <p className="login-tag">{slide.tag}</p>
        <h1>{slide.title}</h1>
        <p className="login-lead">{slide.body}</p>
        <ul className="login-points">
          {slide.points.map((point) => (
            <li key={point.title}>
              <span className="login-point-icon">
                <Icon name={point.icon} />
              </span>
              <span>
                <strong>{point.title}</strong>
                <small>{point.sub}</small>
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="login-dots" role="tablist" aria-label="Slides">
        {SLIDES.map((s, i) => (
          <button
            key={s.tag}
            type="button"
            role="tab"
            aria-selected={i === index}
            aria-label={`${s.tag}, slide ${i + 1} of ${SLIDES.length}`}
            className={i === index ? 'is-active' : undefined}
            onClick={() => setIndex(i)}
          >
            <span className="login-dot-fill" />
          </button>
        ))}
      </div>
    </aside>
  )
}

/**
 * "Forgot your password?": asks for a reset link. The answer is the same whether
 * or not the account exists, so all it can say is what to expect.
 */
function ForgotPassword({ initial, onBack }) {
  const [identifier, setIdentifier] = useState(initial || '')
  const [answer, setAnswer] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function onSubmit(event) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const result = await post('/api/auth/password/forgot', { identifier })
      setAnswer(result.detail)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="signin-card" onSubmit={onSubmit} aria-labelledby="forgot-title">
      <div className="signin-mark">
        <LogoFull width={196} />
      </div>
      <h2 className="signin-wordmark" id="forgot-title">
        Forgot your password?
      </h2>
      {answer ? (
        <>
          <p className="signin-note" role="status">
            {answer}
          </p>
          <button className="btn primary signin-btn" type="button" onClick={onBack}>
            Back to sign in
          </button>
        </>
      ) : (
        <>
          <p className="signin-welcome">
            Enter your username or email address. We will send a link to choose a new password to
            the email address or phone number on your account.
          </p>
          {error ? (
            <p className="signin-err" role="alert">
              {error}
            </p>
          ) : null}
          <label className="signin-label" htmlFor="forgot-identifier">
            Username or email
          </label>
          <input
            id="forgot-identifier"
            className="signin-input"
            autoComplete="username"
            required
            autoFocus
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
          />
          <button className="btn primary signin-btn" type="submit" disabled={busy}>
            {busy ? 'Sending…' : 'Send me a link'}
          </button>
          <div className="signin-hint">
            <button type="button" className="btn-link" onClick={onBack}>
              Back to sign in
            </button>
          </div>
        </>
      )}
    </form>
  )
}

export default function Login() {
  const { signIn, completeSignIn } = useAuth()
  const [forgot, setForgot] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  // Set once the password is right on an account with two-factor sign-in on.
  const [mfaToken, setMfaToken] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // The seed data's demo logins are listed only when the server says so
  // (SHOW_DEMO_LOGINS): a live system must never print them.
  const [demoLogins, setDemoLogins] = useState(false)

  useEffect(() => {
    let live = true
    fetch(`${import.meta.env.VITE_API_BASE || ''}/api/health`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => live && setDemoLogins(Boolean(body?.demo_logins)))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])

  async function onSubmit(event) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      if (mfaToken) {
        await completeSignIn(mfaToken, code)
      } else {
        const result = await signIn(username, password)
        if (result?.mfaToken) {
          setMfaToken(result.mfaToken)
          setPassword('')
        }
      }
    } catch (err) {
      setError(err.message)
      // An expired half-finished sign-in starts again from the password.
      if (mfaToken && err.status === 401 && /expired/i.test(err.message)) setMfaToken(null)
      setCode('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-page">
      <Slideshow />

      <main className="login-side">
        {forgot ? (
          <ForgotPassword
            initial={username}
            onBack={() => {
              setForgot(false)
              setError('')
            }}
          />
        ) : (
        <form className="signin-card" onSubmit={onSubmit} aria-labelledby="signin-title">
          <div className="signin-mark">
            <LogoFull width={196} />
          </div>
          <h2 className="signin-wordmark" id="signin-title">
            {mfaToken ? 'One more step' : 'Welcome back'}
          </h2>
          <p className="signin-welcome">
            {mfaToken
              ? 'Enter the six-digit code your authenticator app shows for this account.'
              : 'Sign in to your account to continue.'}
          </p>

          {error ? (
            <p className="signin-err" role="alert">
              {error}
            </p>
          ) : null}

          {mfaToken ? (
            <>
              <label className="signin-label" htmlFor="signin-code">
                Authenticator code
              </label>
              <input
                id="signin-code"
                className="signin-input signin-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9 ]{6,7}"
                maxLength={7}
                required
                autoFocus
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
              <button className="btn primary signin-btn" type="submit" disabled={busy}>
                {busy ? 'Checking…' : 'Verify and sign in'}
              </button>
              <div className="signin-hint">
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => {
                    setMfaToken(null)
                    setCode('')
                    setError('')
                  }}
                >
                  Use a different account
                </button>
                <br />
                Lost your phone? An administrator can turn two-factor sign-in off for you on the
                Users page.
              </div>
            </>
          ) : (
            <>
              <label className="signin-label" htmlFor="signin-username">
                Username
              </label>
              <input
                id="signin-username"
                className="signin-input"
                name="username"
                autoComplete="username"
                required
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
              <label className="signin-label" htmlFor="signin-password">
                Password
              </label>
              <input
                id="signin-password"
                className="signin-input"
                type="password"
                name="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button className="btn primary signin-btn" type="submit" disabled={busy}>
                {busy ? 'Signing in…' : 'Sign in'}
              </button>
              <div className="signin-hint">
                <div className="signin-links">
                  <button type="button" className="btn-link" onClick={() => setForgot(true)}>
                    Forgot your password?
                  </button>
                  <InstallLink />
                </div>
                {demoLogins ? (
                  <span className="demo">
                    Demo logins after <code>manage.py seed</code>: admin / admin123 · officer /
                    officer123 · teller / teller123 · viewer / viewer123
                  </span>
                ) : null}
              </div>
            </>
          )}
        </form>
        )}
      </main>
    </div>
  )
}
