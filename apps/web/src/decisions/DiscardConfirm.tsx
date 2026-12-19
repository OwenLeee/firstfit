import { useEffect, useId, useRef } from 'react'

/**
 * Asks before an action replaces the technician's unsaved draft edits. Takes
 * focus on the safe choice when it opens; Escape keeps editing.
 */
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
  const keepEditing = useRef<HTMLButtonElement>(null)
  useEffect(() => keepEditing.current?.focus(), [])
  return (
    <div
      className="redraft-confirm"
      role="alertdialog"
      aria-labelledby={questionId}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        onCancel()
      }}
    >
      <p id={questionId}>{question}</p>
      <div className="redraft-confirm-actions">
        <button type="button" className="btn btn--primary" onClick={onConfirm} disabled={disabled}>
          {confirmLabel}
        </button>
        <button ref={keepEditing} type="button" className="btn" onClick={onCancel}>
          Keep editing
        </button>
      </div>
    </div>
  )
}
