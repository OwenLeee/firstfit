import type { CaseSummary } from '../api'

export function GuaranteeBadge({
  status,
  toothFdi,
}: {
  status: CaseSummary['guaranteeStatus']
  toothFdi: number
}) {
  if (status === 'ELIGIBLE')
    return <span className="badge ok">FirstFit Guaranteed</span>
  if (status === 'PENDING_RX')
    return (
      <span className="badge pending">Guarantee pending Rx confirmation</span>
    )
  if (status === 'EXCLUDED')
    return (
      <span className="badge bad">
        Not covered: clearance at tooth {toothFdi}
      </span>
    )
  return null
}
