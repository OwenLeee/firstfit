/** A load that failed, with a way to ask again. */
export function LoadError({
  message,
  onRetry,
  retrying,
}: {
  message: string
  onRetry: () => void
  retrying: boolean
}) {
  return (
    <div className="state error">
      <p role="alert">{message}</p>
      <button type="button" className="btn btn--sm" onClick={onRetry} disabled={retrying}>
        {retrying ? 'Trying again…' : 'Try again'}
      </button>
    </div>
  )
}
