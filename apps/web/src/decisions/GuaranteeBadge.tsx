import type { CaseSummary } from '../api'

export function GuaranteeBadge({
  status,
  toothFdi,
  compact = false,
}: {
  status: CaseSummary['guaranteeStatus']
  toothFdi: number
  /** For a table cell: a short pending label, and a dash instead of nothing. */
  compact?: boolean
}) {
  if (status === 'ELIGIBLE')
    return <span className="badge ok">FirstFit Guaranteed</span>
  if (status === 'PENDING_RX')
    return (
      <span className="badge pending">
        {compact ? 'Pending Rx confirmation' : 'Guarantee pending Rx confirmation'}
      </span>
    )
  if (status === 'EXCLUDED')
    return (
      <span className="badge bad">
        Not covered: clearance at tooth {toothFdi}
      </span>
    )
  return compact ? <span className="muted">—</span> : null
}
