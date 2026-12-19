import type { DoctorPeriod } from '../api'
import { PERIODS } from './labels'

/** "Last 90 days" / "All": the period the figures cover. */
export function PeriodTabs({
  period,
  onPeriod,
}: {
  period: DoctorPeriod
  onPeriod: (p: DoctorPeriod) => void
}) {
  return (
    <div className="tabs" role="tablist" aria-label="Period">
      {PERIODS.map((p) => (
        <button
          key={p.key}
          type="button"
          role="tab"
          aria-selected={period === p.key}
          className="tab"
          onClick={() => onPeriod(p.key)}
        >
          {p.label}
        </button>
      ))}
    </div>
  )
}
