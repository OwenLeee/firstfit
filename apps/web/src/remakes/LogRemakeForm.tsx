import { type FormEvent, useId, useState } from 'react'
import { ConflictError, type RemakeReason, TECHNICIAN, useLogRemake } from '../api'
import { NAME_MAX_LENGTH, NOTE_MAX_LENGTH } from '../text-limits'
import { REASON_GROUPS, REASON_LABEL } from './labels'

const pad2 = (n: number) => String(n).padStart(2, '0')

/** A day in local time as an `<input type="date">` value: "2026-12-19". */
function dateValue(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/**
 * Logs the remake a dentist asked for on a shipped case. The requested day
 * defaults to today and can be neither later nor before the case shipped;
 * cleared, it is left out and the lab's today is used.
 */
export function LogRemakeForm({
  caseId,
  shippedAt,
  onCancel,
}: {
  caseId: string
  shippedAt: string | null
  onCancel: () => void
}) {
  const ids = { reason: useId(), date: useId(), note: useId(), by: useId() }
  const log = useLogRemake(caseId)
  // Today as the form opened; it is the default and the latest day allowed.
  const [today] = useState(() => dateValue(new Date()))
  const [reason, setReason] = useState<RemakeReason | ''>('')
  const [requestedOn, setRequestedOn] = useState(today)
  const [note, setNote] = useState('')
  const [loggedBy, setLoggedBy] = useState(TECHNICIAN)
  const ready = reason !== '' && loggedBy.trim() !== ''

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (reason === '' || !ready) return
    log.mutate({
      reason,
      requestedOn: requestedOn || undefined,
      note: note.trim() || undefined,
      loggedBy: loggedBy.trim(),
    })
  }

  return (
    <form className="remake-form" onSubmit={submit} aria-label="Log remake">
      <label htmlFor={ids.reason}>Reason</label>
      <select
        id={ids.reason}
        required
        value={reason}
        onChange={(e) => setReason(e.target.value as RemakeReason | '')}
      >
        <option value="" disabled>
          Choose a reason
        </option>
        {REASON_GROUPS.map((g) => (
          <optgroup key={g.label} label={g.label}>
            {g.reasons.map((r) => (
              <option key={r} value={r}>
                {REASON_LABEL[r]}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <label htmlFor={ids.date}>Requested on</label>
      <input
        id={ids.date}
        type="date"
        max={today}
        min={shippedAt ? dateValue(new Date(shippedAt)) : undefined}
        value={requestedOn}
        onChange={(e) => setRequestedOn(e.target.value)}
      />
      <label htmlFor={ids.note}>Note</label>
      <textarea
        id={ids.note}
        rows={3}
        maxLength={NOTE_MAX_LENGTH}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <label htmlFor={ids.by}>Logged by</label>
      <input
        id={ids.by}
        type="text"
        required
        maxLength={NAME_MAX_LENGTH}
        value={loggedBy}
        onChange={(e) => setLoggedBy(e.target.value)}
      />
      {log.error && !(log.error instanceof ConflictError) && (
        <p className="draft-source error" role="alert">
          {log.error.message}
        </p>
      )}
      <div className="actions">
        <button type="submit" className="btn btn--primary" disabled={!ready || log.isPending}>
          {log.isPending ? 'Logging…' : 'Log remake'}
        </button>
        <button type="button" className="btn btn--quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
