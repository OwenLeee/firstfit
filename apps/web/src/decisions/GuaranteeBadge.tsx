import type { CaseSummary } from '../api'
import { Tooltip } from '../Tooltip'

/**
 * The guarantee covers a remake caused by insufficient occlusal clearance on
 * the tooth, and nothing wider. Each badge says so in a tooltip.
 */
export function GuaranteeBadge({
  status,
  toothFdi,
  compact = false,
}: {
  status: CaseSummary['guaranteeStatus']
  toothFdi: number
  /**
   * For a table cell: short labels (the tooth has its own column; the
   * tooltip names it), and a dash instead of nothing.
   */
  compact?: boolean
}) {
  if (status === 'ELIGIBLE')
    return (
      <Tooltip
        className="badge ok"
        wrap
        floating
        tooltip={`The lab covers a remake caused by insufficient occlusal clearance on tooth ${toothFdi}.`}
      >
        FirstFit Guaranteed
      </Tooltip>
    )
  if (status === 'PENDING_RX')
    return (
      <Tooltip
        className="badge pending"
        wrap
        floating
        tooltip="The occlusal clearance guarantee starts once a technician confirms the Rx."
      >
        {compact
          ? 'Pending Rx confirmation'
          : 'Clearance guarantee pending Rx confirmation'}
      </Tooltip>
    )
  if (status === 'EXCLUDED')
    return (
      <Tooltip
        className="badge bad"
        wrap
        floating
        tooltip={`The occlusal clearance guarantee doesn't apply to tooth ${toothFdi}.`}
      >
        {compact ? 'Not covered' : `Not covered: clearance at tooth ${toothFdi}`}
      </Tooltip>
    )
  return compact ? <span className="muted">—</span> : null
}
