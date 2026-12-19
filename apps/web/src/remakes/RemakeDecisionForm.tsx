import { type FormEvent, useId, useState } from 'react'
import {
  ConflictError,
  type RemakeOutcome,
  type RemakeView,
  TECHNICIAN,
  useRemakeDecision,
} from '../api'
import { NAME_MAX_LENGTH, NOTE_MAX_LENGTH } from '../text-limits'
import { OUTCOME_LABEL, OUTCOMES, noteRequired, suggestedOutcome } from './labels'

/** A whole percent from 1 to 100, as the API takes it; null otherwise. */
function parseRate(text: string): number | null {
  const n = Number(text)
  return text.trim() !== '' && Number.isInteger(n) && n >= 1 && n <= 100 ? n : null
}

/**
 * The lab's decision on a remake. The suggested outcome is preselected; a
 * decision that differs from it, or a technician's judgement, needs a note.
 */
export function RemakeDecisionForm({
  caseId,
  remake,
}: {
  caseId: string
  remake: RemakeView
}) {
  const ids = { rate: useId(), note: useId(), hint: useId(), by: useId() }
  const decide = useRemakeDecision(caseId)
  const { suggestion } = remake
  const suggested = suggestedOutcome(suggestion.kind)
  const [outcome, setOutcome] = useState<RemakeOutcome | null>(suggested)
  // The suggestion's own rate, so a policy change since the remake was
  // logged does not make the prefilled rate differ from it.
  const [rate, setRate] = useState(
    String(suggestion.chargeRatePct ?? remake.policyChargeRatePct),
  )
  const [note, setNote] = useState('')
  const [decidedBy, setDecidedBy] = useState(TECHNICIAN)

  const charging = outcome === 'CHARGED_PER_POLICY'
  const chargeRatePct = charging ? parseRate(rate) : null
  const judges = suggestion.kind === 'TECHNICIAN_JUDGES'
  const needsNote =
    outcome === null ? judges : noteRequired(suggestion, outcome, chargeRatePct)
  const ready =
    outcome !== null &&
    (!charging || chargeRatePct !== null) &&
    (!needsNote || note.trim() !== '') &&
    decidedBy.trim() !== ''

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!ready) return
    decide.mutate({
      outcome,
      chargeRatePct,
      note: note.trim() || undefined,
      decidedBy: decidedBy.trim(),
    })
  }

  return (
    <form className="remake-form" onSubmit={submit}>
      <fieldset>
        <legend>Decision</legend>
        <div className="remake-choices">
          {OUTCOMES.map((o) => (
            <label key={o}>
              <input
                type="radio"
                name={`remake-outcome-${remake.id}`}
                value={o}
                checked={outcome === o}
                onChange={() => setOutcome(o)}
              />
              {OUTCOME_LABEL[o]}
              {o === suggested && <span className="tag">Suggested</span>}
            </label>
          ))}
        </div>
      </fieldset>
      {charging && (
        <div className="remake-rate">
          <label htmlFor={ids.rate}>Rate charged</label>
          <span className="with-unit">
            <input
              id={ids.rate}
              type="number"
              inputMode="numeric"
              min={1}
              max={100}
              step={1}
              required
              value={rate}
              onChange={(e) => setRate(e.target.value)}
            />
            <span className="unit">%</span>
          </span>
        </div>
      )}
      <label htmlFor={ids.note}>Note</label>
      {needsNote && (
        <p className="remake-hint" id={ids.hint}>
          {judges
            ? 'Say why you decided this way'
            : 'Say why the decision differs from the suggestion'}
        </p>
      )}
      <textarea
        id={ids.note}
        rows={3}
        required={needsNote}
        maxLength={NOTE_MAX_LENGTH}
        aria-describedby={needsNote ? ids.hint : undefined}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <label htmlFor={ids.by}>Decided by</label>
      <input
        id={ids.by}
        type="text"
        required
        maxLength={NAME_MAX_LENGTH}
        value={decidedBy}
        onChange={(e) => setDecidedBy(e.target.value)}
      />
      {decide.error && !(decide.error instanceof ConflictError) && (
        <p className="draft-source error" role="alert">
          {decide.error.message}
        </p>
      )}
      <div className="actions">
        <button
          type="submit"
          className="btn btn--primary"
          disabled={!ready || decide.isPending}
        >
          {decide.isPending ? 'Recording…' : 'Record decision'}
        </button>
      </div>
    </form>
  )
}
