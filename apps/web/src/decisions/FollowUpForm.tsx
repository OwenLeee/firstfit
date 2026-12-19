import { type FormEvent, useId, useState } from 'react'
import {
  type CaseDetail,
  ConflictError,
  type FollowUpOutcome,
  TECHNICIAN,
  useFollowUp,
} from '../api'

/** Longest note the API takes, after trimming. */
const NOTE_MAX_LENGTH = 500

/** Longest name the API takes, after trimming. */
const NAME_MAX_LENGTH = 100

const CHOICES: { value: FollowUpOutcome; label: string }[] = [
  { value: 'RESCAN', label: 'Dentist will rescan' },
  { value: 'PROCEED', label: 'Proceed as is' },
]

/** Why the case waits for a call: the dentist asked, or the link ran out. */
function reasonLine(c: CaseDetail): string {
  return c.decision?.status === 'EXPIRED'
    ? 'The link ran out unanswered'
    : 'The dentist asked for a call'
}

/** What proceeding means for the guarantee, as the message to the dentist put it. */
function proceedConsequence(c: CaseDetail): string {
  const sent = c.decision?.finalMessage?.options.find((o) => o.key === 'proceed')
  return (
    sent?.consequence ??
    `The clearance guarantee will not cover tooth ${c.toothFdi}.`
  )
}

/**
 * The lab's record of a follow-up call, for a case in FOLLOW_UP: what was
 * agreed, written down, and who recorded it.
 */
export function FollowUpForm({ c }: { c: CaseDetail }) {
  const ids = { note: useId(), hint: useId(), by: useId(), consequence: useId() }
  const followUp = useFollowUp(c.id)
  const [outcome, setOutcome] = useState<FollowUpOutcome | null>(null)
  const [note, setNote] = useState('')
  const [recordedBy, setRecordedBy] = useState(TECHNICIAN)
  const ready =
    outcome !== null && note.trim() !== '' && recordedBy.trim() !== ''

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!ready) return
    followUp.mutate({
      outcome,
      note: note.trim(),
      recordedBy: recordedBy.trim(),
    })
  }

  return (
    <section className="follow-up" aria-labelledby="follow-up-h">
      <div className="sec-h">
        <h2 id="follow-up-h">Follow-up</h2>
      </div>
      <p className="follow-up-why">{reasonLine(c)}</p>
      <form className="follow-up-form" onSubmit={submit}>
        <fieldset>
          <legend>Outcome of the call</legend>
          <div className="follow-up-choices">
            {CHOICES.map((o) => (
              <label key={o.value}>
                <input
                  type="radio"
                  name={`follow-up-${c.id}`}
                  value={o.value}
                  checked={outcome === o.value}
                  aria-describedby={
                    o.value === 'PROCEED' && outcome === 'PROCEED'
                      ? ids.consequence
                      : undefined
                  }
                  onChange={() => setOutcome(o.value)}
                />
                {o.label}
              </label>
            ))}
          </div>
          {outcome === 'PROCEED' && (
            <p className="follow-up-consequence" id={ids.consequence}>
              {proceedConsequence(c)}
            </p>
          )}
        </fieldset>
        <label htmlFor={ids.note}>What was agreed</label>
        {/* The note is required; say so, so a disabled button is not a puzzle. */}
        <p className="follow-up-hint" id={ids.hint}>
          Say what was agreed on the call
        </p>
        <textarea
          id={ids.note}
          required
          aria-describedby={ids.hint}
          rows={3}
          maxLength={NOTE_MAX_LENGTH}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <label htmlFor={ids.by}>Recorded by</label>
        <input
          id={ids.by}
          type="text"
          required
          maxLength={NAME_MAX_LENGTH}
          value={recordedBy}
          onChange={(e) => setRecordedBy(e.target.value)}
        />
        {followUp.error && !(followUp.error instanceof ConflictError) && (
          <p className="draft-source error" role="alert">
            {followUp.error.message}
          </p>
        )}
        <div className="actions">
          <button
            type="submit"
            className="btn btn--primary"
            disabled={!ready || followUp.isPending}
          >
            {followUp.isPending ? 'Recording…' : 'Record outcome'}
          </button>
        </div>
      </form>
    </section>
  )
}
