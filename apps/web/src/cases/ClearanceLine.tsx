import type { CaseDetail } from '../api'
import { formatMm, formatMmRange } from '../format'

/**
 * The case's minimum clearance and the threshold it is held to; while the
 * material is unresolved, the range of thresholds it could still take.
 */
export function ClearanceLine({
  c,
}: {
  c: Pick<CaseDetail, 'minClearanceMm' | 'thresholdMm' | 'thresholdRangeMm'>
}) {
  const range = c.thresholdRangeMm
  return (
    <p>
      Min clearance <strong>{formatMm(c.minClearanceMm)}</strong> ·{' '}
      {range && range.min !== range.max
        ? `Threshold depends on material (${formatMmRange(range.min, range.max)})`
        : `threshold ${formatMm(range ? range.min : c.thresholdMm)}`}
    </p>
  )
}
