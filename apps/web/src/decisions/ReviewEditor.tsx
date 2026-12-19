import { useState } from 'react'
import {
  type CaseDecision,
  type DecisionDraft,
  type DecisionOptionKey,
  GuardrailError,
  useRedraft,
  type useSendDecision,
} from '../api'
import { DiscardConfirm } from './DiscardConfirm'
import { useReportDraftEdited } from './draft-edits'
import { useReturnFocus } from './return-focus'

const OPTION_KEYS: DecisionOptionKey[] = ['rescan', 'proceed', 'call_me']

const timeFormat = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

type OptionLabels = CaseDecision['optionLabels']

const emptyDraft = (labels: OptionLabels): DecisionDraft => ({
  subject: '',
  body: '',
  cited_findings: [],
  options: OPTION_KEYS.map((key) => ({
    key,
    label: labels[key],
    consequence: '',
  })),
})

/** Each option keeps the fixed label for its key; only the consequence is edited. */
const withLabels = (d: DecisionDraft, labels: OptionLabels): DecisionDraft => ({
  ...d,
  options: d.options.map((o) => ({ ...o, label: labels[o.key] })),
})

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
  const labels = decision.optionLabels
  const [initial] = useState<DecisionDraft>(() =>
    ai ? withLabels(ai.draft, labels) : emptyDraft(labels),
  )
  const [draft, setDraft] = useState<DecisionDraft>(initial)
  const [confirming, setConfirming] = useState(false)
  const redraftButton = useReturnFocus<HTMLButtonElement>(confirming)
  const edited = JSON.stringify(draft) !== JSON.stringify(initial)
  useReportDraftEdited(edited)
  const redraft = useRedraft(caseId)

  const complete = draft.subject.trim() !== '' && draft.body.trim() !== ''

  const setConsequence = (i: number, consequence: string) =>
    setDraft({
      ...draft,
      options: draft.options.map((o, j) =>
        j === i ? { ...o, consequence } : o,
      ),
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
        <div className={ai.guardrail.passed ? 'draft-source' : 'draft-source error'}>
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
        <p className="draft-source error">AI draft unavailable — write the message</p>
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
            <span className="option-name">{o.label}</span>
            <textarea
              aria-label={`${o.label} consequence`}
              placeholder="Consequence"
              value={o.consequence}
              onChange={(e) => setConsequence(i, e.target.value)}
            />
          </div>
        ))}
      </fieldset>
      {send.error instanceof GuardrailError ? (
        <div className="draft-source error rejected" role="alert">
          The message was rejected:
          <ul>
            {send.error.violations.map((v) => (
              <li key={v}>{v}</li>
            ))}
          </ul>
        </div>
      ) : (
        send.error && (
          <p className="draft-source error" role="alert">
            {send.error.message}
          </p>
        )
      )}
      {redraft.error && (
        <p className="draft-source error" role="alert">
          {redraft.error.message}
        </p>
      )}
      {confirming && (
        <DiscardConfirm
          question="Redraft and discard your edits?"
          confirmLabel="Discard and redraft"
          onConfirm={() => {
            setConfirming(false)
            redraft.mutate()
          }}
          onCancel={() => setConfirming(false)}
          disabled={redraft.isPending || send.isPending}
        />
      )}
      <div className="actions">
        {!confirming && (
          <button
            ref={redraftButton}
            type="button"
            className="btn"
            onClick={() => (edited ? setConfirming(true) : redraft.mutate())}
            disabled={redraft.isPending || send.isPending}
          >
            {redraft.isPending ? 'Redrafting…' : 'Redraft'}
          </button>
        )}
        <button
          type="submit"
          className="btn btn--primary"
          disabled={!complete || send.isPending || confirming}
        >
          {send.isPending ? 'Sending…' : 'Send to dentist'}
        </button>
      </div>
    </form>
  )
}
