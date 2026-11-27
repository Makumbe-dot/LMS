import { useEffect, useState } from 'react'

import { put } from '../lib/api.js'
import { money, plural } from '../lib/format.js'
import { useOrg } from '../lib/org.jsx'
import { useApi } from '../lib/useApi.js'
import { useToast } from './Toast.jsx'
import { ErrorBanner, Loading } from './ui.jsx'

/**
 * Made-up values, only to show what a borrower would read. The institution, its
 * phone and the currency are the organisation's own, because those are the parts
 * a borrower would see exactly as previewed.
 */
function sampleFor(kind, { orgName, settings }) {
  return {
    first_name: 'Tendai',
    last_name: 'Moyo',
    institution: orgName,
    institution_phone: settings?.phone || '0242 700 100',
    loan_no: 'LN-000123',
    number: '3',
    // On a payout confirmation {amount} is the loan itself, not an instalment.
    amount: money(kind === 'welcome' ? 1000 : 197.02),
    instalment: money(197.02),
    balance: money(591.06),
    due_date: '25 Nov 2026',
    days: '12',
    promised_date: '30 Nov 2026',
    code: '482915',
    minutes: '10',
  }
}

const fill = (text, sample) => text.replace(/\{(\w+)\}/g, (all, name) => sample[name] ?? all)

/** As the bulk message counts it: one SMS holds 160 characters, a longer one 153 a part. */
const smsParts = (length) => (length > 160 ? `about ${Math.ceil(length / 153)} SMS` : 'one SMS')

/**
 * The wording of every message the system sends a borrower. A blank box sends the
 * built-in wording, shown greyed as its placeholder text.
 */
export default function MessageTemplates() {
  const org = useOrg()
  const { toast, toastError } = useToast()
  const { data, error, loading, reload } = useApi('/api/message-templates')
  const [texts, setTexts] = useState({})
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (data) setTexts(Object.fromEntries(data.map((t) => [t.kind, t.template || ''])))
  }, [data])

  async function save(event) {
    event.preventDefault()
    setBusy(true)
    try {
      await put('/api/message-templates', { templates: texts })
      toast('Message wording saved')
      reload()
    } catch (err) {
      toastError(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="card" onSubmit={save}>
      <h3>Borrower messages</h3>
      <p className="muted" style={{ marginTop: 0 }}>
        One wording for each message, whether it goes by SMS, WhatsApp or email. Words in
        braces are filled in for each borrower; leave a box blank to send the standard wording.
      </p>
      <ErrorBanner error={error} onRetry={reload} />
      {loading && !data ? <Loading what="Loading message wording" /> : null}
      {(data || []).map((t) => {
        const text = texts[t.kind] ?? ''
        const id = `template-${t.kind}`
        // Counted filled in, not with its braces: "{first_name}" is twelve
        // characters in the box and six in the borrower's SMS.
        const filled = fill(text || t.default, sampleFor(t.kind, org))
        return (
          <div key={t.kind} className="template">
            <label className="label-text" htmlFor={id}>
              {t.label}
            </label>
            <textarea
              id={id}
              rows={3}
              maxLength={480}
              value={text}
              placeholder={t.default}
              onChange={(e) => setTexts((v) => ({ ...v, [t.kind]: e.target.value }))}
            />
            <div className="template-meta">
              <span className="muted">
                Uses:{' '}
                {t.placeholders.map((p) => (
                  <code key={p.name} title={p.about}>
                    {`{${p.name}}`}
                  </code>
                ))}
              </span>
              <span className="muted" title="With the sample details below filled in">
                {plural(filled.length, 'character')} · {smsParts(filled.length)}
              </span>
            </div>
            <p className="template-preview" aria-label={`${t.label} preview`}>
              {filled}
            </p>
          </div>
        )
      })}
      <div className="row">
        <button type="submit" className="btn primary" disabled={busy || !data}>
          {busy ? 'Saving…' : 'Save wording'}
        </button>
      </div>
    </form>
  )
}
