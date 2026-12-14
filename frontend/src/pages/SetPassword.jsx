import { useEffect, useState } from 'react'

import { LogoFull } from '../brand/Brand.jsx'
import { post } from '../lib/api.js'
import { Slideshow } from './Login.jsx'

/**
 * Where staff choose their own password, from an invitation or a reset link.
 *
 * The token arrives in the address's #fragment, which browsers never send to the
 * server, so it stays out of access logs. It is read once and wiped from the
 * address bar, so it is not left in the browser's history either.
 */
function tokenFromAddress() {
  const token = decodeURIComponent((window.location.hash || '').replace(/^#/, ''))
  if (token && window.history?.replaceState) {
    window.history.replaceState(null, '', window.location.pathname)
  }
  return token
}

export default function SetPassword() {
  const [token] = useState(tokenFromAddress)
  const [account, setAccount] = useState(null)
  const [problem, setProblem] = useState(token ? '' : 'This link is not complete. Open the link you were sent again, or ask for a new one.')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (!token) return undefined
    let live = true
    post('/api/auth/password/link', { token })
      .then((who) => live && setAccount(who))
      .catch((err) => live && setProblem(err.message))
    return () => {
      live = false
    }
  }, [token])

  async function onSubmit(event) {
    event.preventDefault()
    setError('')
    if (password !== confirm) {
      setError('The two passwords are not the same.')
      return
    }
    setBusy(true)
    try {
      await post('/api/auth/password/set', { token, password })
      setDone(true)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const invite = account?.kind === 'invite'
  let content
  if (done) {
    content = (
      <>
        <h2 className="signin-wordmark" id="setpw-title">
          Password set
        </h2>
        <p className="signin-note" role="status">
          Your password is set. Sign in with your username, <strong>{account.username}</strong>, and
          your new password.
        </p>
        <a className="btn primary signin-btn" href="/">
          Go to sign in
        </a>
      </>
    )
  } else if (problem) {
    content = (
      <>
        <h2 className="signin-wordmark" id="setpw-title">
          This link cannot be used
        </h2>
        <p className="signin-err" role="alert">
          {problem}
        </p>
        <a className="btn primary signin-btn" href="/">
          Go to sign in
        </a>
      </>
    )
  } else if (!account) {
    content = (
      <p className="signin-welcome" id="setpw-title">
        Checking your link…
      </p>
    )
  } else {
    content = (
      <>
        <h2 className="signin-wordmark" id="setpw-title">
          {invite ? `Welcome, ${account.full_name}` : 'Choose a new password'}
        </h2>
        <p className="signin-welcome">
          {invite ? 'Choose the password you will sign in with. ' : ''}
          Your username is <strong>{account.username}</strong>. Use at least 10 characters, not
          something common or close to your name. A few unrelated words make a strong, memorable
          password.
        </p>
        {error ? (
          <p className="signin-err" role="alert">
            {error}
          </p>
        ) : null}
        {/* For password managers, which save the username with the password. */}
        <input type="hidden" name="username" autoComplete="username" value={account.username} />
        <label className="signin-label" htmlFor="setpw-new">
          New password
        </label>
        <input
          id="setpw-new"
          className="signin-input"
          type="password"
          autoComplete="new-password"
          minLength={10}
          required
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <label className="signin-label" htmlFor="setpw-confirm">
          Type it again
        </label>
        <input
          id="setpw-confirm"
          className="signin-input"
          type="password"
          autoComplete="new-password"
          minLength={10}
          required
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
        <button className="btn primary signin-btn" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Set my password'}
        </button>
      </>
    )
  }

  return (
    <div className="login-page">
      <Slideshow />
      <main className="login-side">
        <form className="signin-card" onSubmit={onSubmit} aria-labelledby="setpw-title">
          <div className="signin-mark">
            <LogoFull width={196} />
          </div>
          {content}
        </form>
      </main>
    </div>
  )
}
