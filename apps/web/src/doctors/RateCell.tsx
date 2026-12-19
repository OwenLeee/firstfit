import type { Rate } from '../api'
import { formatPct } from './labels'

/**
 * A rate as its counts first: "8 of 10 · adjusted 84%". With n = 0 there is
 * no rate, only a dash; with too few cases to compare, counts only.
 */
export function RateCell({ rate, tooFew }: { rate: Rate; tooFew: boolean }) {
  if (rate.n === 0) {
    return (
      <span className="rate-cell">
        <span className="rate-k">—</span> <span className="rate-n">n = 0</span>
      </span>
    )
  }
  const counts = `${rate.k} of ${rate.n}`
  if (tooFew || rate.raw === null) return <span className="rate-cell num">{counts}</span>
  return (
    <span className="rate-cell num">
      {rate.adjusted !== null
        ? `${counts} · adjusted ${formatPct(rate.adjusted)}`
        : `${counts} · ${formatPct(rate.raw)}`}
    </span>
  )
}
