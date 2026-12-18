import type { CaseSummary } from '../api'
import { Tooltip } from '../Tooltip'
import { Glyph } from '../ui/Glyph'

/**
 * The guarantee covers a remake caused by insufficient occlusal clearance on
 * the tooth, and nothing wider. Each badge says so in a tooltip, and pairs
 * its word with a shape: a seal, a dashed clock, a struck circle.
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
        <Glyph name="seal" />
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
        <Glyph name="pending" />
        {compact ? 'Pending Rx' : 'Clearance guarantee pending Rx confirmation'}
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
        <Glyph name="excluded" />
        {compact ? 'Excluded' : `Excluded: clearance at tooth ${toothFdi}`}
      </Tooltip>
    )
  return compact ? <span className="guar-none">—</span> : null
}
