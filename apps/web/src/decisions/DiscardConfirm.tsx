import { useId } from 'react'

/** Asks before an action replaces the technician's unsaved draft edits. */
export function DiscardConfirm({
  question,
  confirmLabel,
  onConfirm,
  onCancel,
  disabled = false,
}: {
  question: string
  confirmLabel: string
  onConfirm: () => void
  onCancel: () => void
  disabled?: boolean
}) {
  const questionId = useId()
  return (
    <div
      className="redraft-confirm"
      role="alertdialog"
      aria-labelledby={questionId}
    >
      <p id={questionId}>{question}</p>
      <div className="redraft-confirm-actions">
        <button type="button" className="btn btn--primary" onClick={onConfirm} disabled={disabled}>
          {confirmLabel}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Keep editing
        </button>
      </div>
    </div>
  )
}
