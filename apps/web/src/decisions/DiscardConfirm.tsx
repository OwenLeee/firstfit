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
  return (
    <span className="redraft-confirm" role="alertdialog">
      <span>{question}</span>
      <button type="button" onClick={onConfirm} disabled={disabled}>
        {confirmLabel}
      </button>
      <button type="button" onClick={onCancel}>
        Keep editing
      </button>
    </span>
  )
}
