import { useState } from 'react'

import { LogoFull } from '../brand/Brand.jsx'
import { post, setTokens } from '../lib/api.js'
import { useAuth } from '../lib/auth.jsx'
import { Slideshow } from './Login.jsx'

/**
 * Shown instead of the system to someone signed in with a temporary password an
 * administrator gave them: they choose their own before anything else. The server
 * refuses every other request until they do, so this is the only way on.
 */
export default function ChangeTemporaryPassword() {
  const { user, updateUser, signOut } = useAuth()
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function onSubmit(event) {
    event.preventDefault()
    setError('')
    if (password !== confirm) {
      setError('The two new passwords are not the same.')
      return
    }
    setBusy(true)
    try {
      const result = await post('/api/auth/change-password', {
        current_password: current,
        new_password: password,
      })
      // The change ends every session, this one too, so keep the fresh pair.
      setTokens(result)
      updateUser(result.user)
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <div className="login-page">
      <Slideshow />
      <main className="login-side">
        <form className="signin-card" onSubmit={onSubmit} aria-labelledby="temppw-title">
          <div className="signin-mark">
            <LogoFull width={196} />
          </div>
          <h2 className="signin-wordmark" id="temppw-title">
            Welcome, {user?.full_name || user?.username}
          </h2>
          <p className="signin-welcome">
            You signed in with a temporary password. Choose your own to carry on. Use at least 10
            characters, not something common or close to your name. A few unrelated words make a
            strong, memorable password.
          </p>
          {error ? (
            <p className="signin-err" role="alert">
              {error}
            </p>
          ) : null}
          {/* For password managers, which save the username with the password. */}
          <input type="hidden" name="username" autoComplete="username" value={user?.username || ''} />
          <label className="signin-label" htmlFor="temppw-current">
            Temporary password
          </label>
          <input
            id="temppw-current"
            className="signin-input"
            type="password"
            autoComplete="current-password"
            required
            autoFocus
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
          <label className="signin-label" htmlFor="temppw-new">
            New password
          </label>
          <input
            id="temppw-new"
            className="signin-input"
            type="password"
            autoComplete="new-password"
            minLength={10}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <label className="signin-label" htmlFor="temppw-confirm">
            Type it again
          </label>
          <input
            id="temppw-confirm"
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
          <div className="signin-hint">
            <button type="button" className="btn-link" onClick={signOut}>
              Sign out
            </button>
          </div>
        </form>
      </main>
    </div>
  )
}
