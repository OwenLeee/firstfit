import { useState } from 'react'
import {
  type CaseDecision,
  type DecisionDraft,
  type DecisionOptionKey,
  GuardrailError,
  useRedraft,
  type useSendDecision,
} from '../api'
import { formatStatus } from '../format'

const OPTION_KEYS: DecisionOptionKey[] = ['rescan', 'proceed', 'call_me']

const timeFormat = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

/** "call_me" -> "Call me". */
const optionName = (key: DecisionOptionKey) => formatStatus(key)

const EMPTY_DRAFT: DecisionDraft = {
  subject: '',
  body: '',
  cited_findings: [],
  options: OPTION_KEYS.map((key) => ({ key, label: '', consequence: '' })),
}

/**
 * Editable draft. Remounted (keyed) when a new AI draft arrives. The send
 * mutation belongs to the parent, which keeps showing its result (the dentist
 * link) after this editor unmounts.
 */
export function ReviewEditor({
  caseId,
  decision,
  send,
  redraftedAt = null,
}: {
  caseId: string
  decision: CaseDecision
  send: ReturnType<typeof useSendDecision>
  /** When a redraft last finished, so an unchanged text still shows it ran. */
  redraftedAt?: Date | null
}) {
  const ai = decision.aiDraft
  const [initial] = useState<DecisionDraft>(ai?.draft ?? EMPTY_DRAFT)
  const [draft, setDraft] = useState<DecisionDraft>(initial)
  const [confirming, setConfirming] = useState(false)
  const edited = JSON.stringify(draft) !== JSON.stringify(initial)
  const redraft = useRedraft(caseId)

  const complete =
    draft.subject.trim() !== '' &&
    draft.body.trim() !== '' &&
    draft.options.every((o) => o.label.trim() !== '')

  const setOption = (
    i: number,
    patch: Partial<DecisionDraft['options'][number]>,
  ) =>
    setDraft({
      ...draft,
      options: draft.options.map((o, j) => (j === i ? { ...o, ...patch } : o)),
    })

  return (
    <form
      className="review-editor"
      onSubmit={(e) => {
        e.preventDefault()
        send.mutate(draft)
      }}
    >
      {redraftedAt && (
        <p className="muted redrafted">
          Redrafted at {timeFormat.format(redraftedAt)}
        </p>
      )}
      {ai ? (
        <div className={ai.guardrail.passed ? 'muted' : 'error'}>
          {ai.source === 'llm' ? 'AI draft' : 'Template draft'} · guardrail{' '}
          {ai.guardrail.passed ? 'passed' : 'failed'}
          {ai.guardrail.violations.length > 0 && (
            <ul>
              {ai.guardrail.violations.map((v) => (
                <li key={v}>{v}</li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <p className="error">AI draft unavailable — write the message</p>
      )}
      <label>
        Subject
        <input
          value={draft.subject}
          onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
        />
      </label>
      <label>
        Message
        <textarea
          rows={8}
          value={draft.body}
          onChange={(e) => setDraft({ ...draft, body: e.target.value })}
        />
      </label>
      <fieldset>
        <legend>Options for the dentist</legend>
        {draft.options.map((o, i) => (
          <div key={o.key} className="option-row">
            <span className="option-name">{optionName(o.key)}</span>
            <input
              aria-label={`${optionName(o.key)} label`}
              placeholder="Label"
              value={o.label}
              onChange={(e) => setOption(i, { label: e.target.value })}
            />
            <textarea
              rows={2}
              aria-label={`${optionName(o.key)} consequence`}
              placeholder="Consequence"
              value={o.consequence}
              onChange={(e) => setOption(i, { consequence: e.target.value })}
            />
          </div>
        ))}
      </fieldset>
      {send.error instanceof GuardrailError ? (
        <div className="error" role="alert">
          The message was rejected:
          <ul>
            {send.error.violations.map((v) => (
              <li key={v}>{v}</li>
            ))}
          </ul>
        </div>
      ) : (
        send.error && <p className="error">{send.error.message}</p>
      )}
      {redraft.error && <p className="error">{redraft.error.message}</p>}
      <div className="actions">
        {confirming ? (
          <span className="redraft-confirm" role="alertdialog">
            <span>Redraft and discard your edits?</span>
            <button
              type="button"
              onClick={() => {
                setConfirming(false)
                redraft.mutate()
              }}
              disabled={redraft.isPending || send.isPending}
            >
              Discard and redraft
            </button>
            <button type="button" onClick={() => setConfirming(false)}>
              Keep editing
            </button>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => (edited ? setConfirming(true) : redraft.mutate())}
            disabled={redraft.isPending || send.isPending}
          >
            {redraft.isPending ? 'Redrafting…' : 'Redraft'}
          </button>
        )}
        <button type="submit" disabled={!complete || send.isPending}>
          {send.isPending ? 'Sending…' : 'Send to dentist'}
        </button>
      </div>
    </form>
  )
}
