import { useState } from 'react'

import DataTable from '../components/DataTable.jsx'
import Modal, { FormModal } from '../components/Modal.jsx'
import { useToast } from '../components/Toast.jsx'
import { Check, ErrorBanner, Field, Loading, PageHeader } from '../components/ui.jsx'
import { patch, post } from '../lib/api.js'
import { rightsLabel } from '../lib/auth.jsx'
import { money, plural } from '../lib/format.js'
import { useOrg } from '../lib/org.jsx'
import { useApi } from '../lib/useApi.js'

/**
 * What a user may do, short enough for a table cell: "Administrator", "Read
 * only", the one right they hold, or "9 rights" with the list in a tooltip. The
 * whole list on one line pushed Branch, Phone and Two-factor off the screen.
 */
function AccessSummary({ user, catalogue }) {
  if (user.role === 'admin') return <span className="tag-warn">Administrator</span>
  const held = user.rights?.length ?? 0
  if (held <= 1) return rightsLabel(user, catalogue)
  return <span title={rightsLabel(user, catalogue)}>{plural(held, 'right')}</span>
}

/**
 * The link a user chooses their password with. Shown to the administrator every
 * time, sent or not: until email or SMS is connected, they pass it on themselves.
 */
function PasswordLink({ result, onClose }) {
  const [copied, setCopied] = useState(false)
  const invite = result.kind === 'invite'

  async function copy(event) {
    const field = event.currentTarget.form?.elements?.namedItem('password-link')
    try {
      await navigator.clipboard.writeText(result.url)
    } catch {
      // No clipboard permission (plain http, an old browser): select it to copy by hand.
      field?.select()
      document.execCommand?.('copy')
    }
    setCopied(true)
  }

  return (
    <Modal
      title={invite ? `Invitation for ${result.username}` : `Password link for ${result.username}`}
      onClose={onClose}
    >
      <form onSubmit={(event) => event.preventDefault()}>
        <p className={result.sent ? 'tag-ok' : 'muted'} role="status">
          {result.note}
        </p>
        <Field
          label={invite ? 'Their invitation link' : 'Their password link'}
          name="password-link"
          readOnly
          value={result.url}
          onFocus={(event) => event.target.select()}
          hint={`Works once, for ${result.username} only, and expires in ${result.expires_in}. Anyone holding it can set this account's password, so send it only to them, privately.`}
        />
        <div className="row">
          <button type="button" className="btn primary" onClick={copy}>
            {copied ? 'Copied' : 'Copy link'}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Done
          </button>
        </div>
      </form>
    </Modal>
  )
}

// Short words, so a temporary password reads out over the phone without spelling.
const WORDS = ['amber', 'baobab', 'cedar', 'delta', 'ember', 'falcon', 'granite', 'harbour',
  'indigo', 'jasper', 'kestrel', 'lantern', 'mango', 'nectar', 'onyx', 'pebble', 'quartz',
  'river', 'saddle', 'tamarind', 'umber', 'velvet', 'willow', 'zebra']

/** "Cedar-Pebble-4827": a temporary password that passes the password rules. */
export function suggestPassword() {
  const n = new Uint32Array(3)
  crypto.getRandomValues(n)
  const word = (i) => WORDS[n[i] % WORDS.length]
  const cap = (w) => w[0].toUpperCase() + w.slice(1)
  return `${cap(word(0))}-${cap(word(1))}-${1000 + (n[2] % 9000)}`
}

export default function Users() {
  const { toast, toastError } = useToast()
  const { activeBranches } = useOrg()
  const { data, error, loading, reload } = useApi('/api/users')
  const catalogue = useApi('/api/users/rights').data
  const [editing, setEditing] = useState(null) // user object or 'new'
  const [busy, setBusy] = useState(false)
  // The password link just made, shown until the administrator closes it.
  const [link, setLink] = useState(null)
  // The ticks and the role are held here rather than read off the form, so a
  // preset can tick several boxes at once and the boxes hide for an administrator.
  const [role, setRole] = useState('user')
  const [rights, setRights] = useState([])
  // Held here so "Suggest one" can fill it in.
  const [password, setPassword] = useState('')

  function open(target) {
    setPassword('')
    setRole(target === 'new' ? 'user' : target.role)
    setRights(target === 'new' ? [] : target.role === 'admin' ? [] : target.rights || [])
    setEditing(target)
  }

  function toggle(code, on) {
    setRights((held) => (on ? [...held, code] : held.filter((c) => c !== code)))
  }

  async function save(values) {
    setBusy(true)
    try {
      values = { ...values, role, rights: role === 'admin' ? [] : rights }
      if (values.approval_limit === undefined) delete values.approval_limit
      let created = null
      if (editing === 'new') {
        const body = { ...values }
        if (body.branch_id) body.branch = Number(body.branch_id)
        delete body.branch_id
        delete body.unlock
        delete body.reset_mfa
        // No password: the server makes a link where they choose their own.
        created = await post('/api/users', body)
      } else {
        const body = { ...values }
        delete body.username
        body.branch_id = body.branch_id ? Number(body.branch_id) : null
        await patch(`/api/users/${editing.id}`, body)
      }
      setEditing(null)
      reload()
      toast(
        values.password
          ? 'User saved. Give them the temporary password; they choose their own at first sign-in.'
          : 'User saved',
      )
      if (created?.password_link) setLink({ username: created.username, ...created.password_link })
    } catch (err) {
      toastError(err)
    } finally {
      setBusy(false)
    }
  }

  async function sendLink(target) {
    setBusy(true)
    try {
      const result = await post(`/api/users/${target.id}/password-link`)
      setEditing(null)
      setLink({ username: target.username, ...result })
    } catch (err) {
      toastError(err)
    } finally {
      setBusy(false)
    }
  }

  const user = editing === 'new' ? null : editing

  return (
    <>
      <PageHeader
        title="Users"
        meta="An administrator can do everything. Everyone else can do what you tick for them, and with nothing ticked can only read."
      >
        <button type="button" className="btn primary" onClick={() => open('new')}>
          New user
        </button>
      </PageHeader>

      <ErrorBanner error={error} onRetry={reload} />
      {loading && !data ? (
        <Loading what="Loading users" />
      ) : (
        <DataTable
          caption="Users"
          rows={data || []}
          onRowClick={(row) => open(row)}
          empty="No users"
          columns={[
            { key: 'username', header: 'Username', render: (r) => r.username },
            { key: 'name', header: 'Full name', render: (r) => r.full_name },
            {
              key: 'role',
              header: 'Access',
              render: (r) => <AccessSummary user={r} catalogue={catalogue} />,
            },
            { key: 'branch', header: 'Branch', render: (r) => r.branch_name || '-' },
            { key: 'phone', header: 'Phone', render: (r) => r.phone || '-' },
            { key: 'email', header: 'Email', render: (r) => r.email || '-' },
            {
              key: 'active',
              header: 'Active',
              render: (r) =>
                !r.is_active ? (
                  <span className="tag-danger">No</span>
                ) : r.must_change_password ? (
                  <span className="tag-warn" title="Must choose their own password at next sign-in">
                    Temporary password
                  </span>
                ) : r.password_set === false ? (
                  <span className="tag-warn" title="Has not chosen a password yet">
                    Invited
                  </span>
                ) : (
                  <span className="tag-ok">Yes</span>
                ),
            },
            {
              key: 'mfa',
              header: 'Two-factor',
              render: (r) =>
                r.mfa_enabled ? (
                  <span className="tag-ok">On</span>
                ) : r.role !== 'admin' && !r.rights?.length ? (
                  <span className="muted">Off</span>
                ) : (
                  <span className="tag-warn">Off</span>
                ),
            },
          ]}
        />
      )}

      {editing ? (
        <FormModal
          title={user ? `Edit ${user.username}` : 'New user'}
          submitLabel="Save user"
          busy={busy}
          onClose={() => setEditing(null)}
          onSubmit={save}
        >
          <div className="grid cols-2">
            <Field
              label="Username"
              name="username"
              required={!user}
              disabled={Boolean(user)}
              defaultValue={user?.username || ''}
            />
            <Field label="Full name" name="full_name" required defaultValue={user?.full_name || ''} />
            <Field
              as="select"
              label="Access"
              value={role}
              onChange={(event) => setRole(event.target.value)}
              hint={role === 'admin' ? 'Every right, users, settings and the audit log' : undefined}
            >
              <option value="user">User: the rights ticked below</option>
              <option value="admin">Administrator: everything</option>
            </Field>
            <Field
              as="select"
              label="Branch"
              name="branch_id"
              defaultValue={user?.branch_id || ''}
            >
              <option value="">Not assigned</option>
              {activeBranches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Field>
            <Field label="Phone" name="phone" defaultValue={user?.phone || ''} />
            <Field label="Email" name="email" defaultValue={user?.email || ''} />
          </div>
          <div className="row temp-password-row">
            <Field
              label={user ? 'Set a temporary password' : 'Temporary password'}
              name="password"
              type="text"
              autoComplete="off"
              spellCheck={false}
              minLength={10}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              hint={
                user
                  ? 'Leave blank to keep their current password. If you set one, they must change it at their next sign-in.'
                  : 'Give this to them yourself. They must change it the first time they sign in. Leave blank to make an invitation link instead.'
              }
            />
            <button type="button" className="btn small" onClick={() => setPassword(suggestPassword())}>
              Suggest one
            </button>
          </div>
          {user ? (
            <div className="row">
              <button
                type="button"
                className="btn small"
                disabled={busy || !user.is_active}
                onClick={() => sendLink(user)}
              >
                {user.password_set === false ? 'Send a new invitation' : 'Send a password reset link'}
              </button>
              <span className="muted">
                They choose their own password from the link. Their current one keeps working
                until they do.
              </span>
            </div>
          ) : (
            <p className="muted">
              With no temporary password, saving makes a link where they choose their own, sent to
              their email or phone when those are connected, and shown to you to pass on.
            </p>
          )}
          {role === 'admin' ? null : (
            <fieldset className="rights">
              <legend>Access rights</legend>
              {catalogue?.presets?.length ? (
                <div className="row rights-presets">
                  <span className="muted">Start from:</span>
                  {catalogue.presets.map((preset) => (
                    <button
                      key={preset.code}
                      type="button"
                      className="btn small"
                      onClick={() => setRights(preset.rights)}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              ) : null}
              {catalogue ? (
                <div className="rights-grid">
                  {catalogue.rights.map((right) => (
                    <label key={right.code} className="check right">
                      <input
                        type="checkbox"
                        checked={rights.includes(right.code)}
                        onChange={(event) => toggle(right.code, event.target.checked)}
                      />
                      <span>
                        <strong>{right.label}</strong>
                        <small className="muted">{right.description}</small>
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <Loading what="Loading access rights" />
              )}
              {rights.includes('approve') ? (
                <Field
                  label="Approval limit"
                  name="approval_limit"
                  type="number"
                  min="0"
                  step="0.01"
                  defaultValue={user?.approval_limit ?? ''}
                  hint={`The largest loan they may approve. Blank: the organisation's limit${
                    catalogue ? ` of ${money(catalogue.default_approval_limit)}` : ''
                  }.`}
                />
              ) : null}
            </fieldset>
          )}
          {user ? (
            <>
              <Check label="Active" name="is_active" defaultChecked={user.is_active} />
              <Check
                label="Clear any sign-in lockout"
                name="unlock"
                defaultChecked={false}
              />
              {user.mfa_enabled ? (
                <Check
                  label="Turn two-factor sign-in off (a lost phone): they sign in with the password alone until they set it up again"
                  name="reset_mfa"
                  defaultChecked={false}
                />
              ) : null}
            </>
          ) : null}
        </FormModal>
      ) : null}

      {link ? <PasswordLink result={link} onClose={() => setLink(null)} /> : null}
    </>
  )
}
