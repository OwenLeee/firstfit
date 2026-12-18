import { useId } from 'react'

/** The shared ruler for clearance: 0 to 2.0 mm. */
export const SCALE_MAX_MM = 2.0

const BASE = 13

/** Position on the ruler as a percentage, so the bar fits any width. */
const pct = (mm: number) => `${(Math.min(Math.max(mm, 0), SCALE_MAX_MM) / SCALE_MAX_MM) * 100}%`

const TICKS = Array.from({ length: 21 }, (_, i) => i / 10)

/**
 * A measured value against its required minimum on one ruler. Below the
 * minimum is hatched; a range (material still unresolved) is shaded between
 * its two marks. The measured value is a pointer, vermilion when short.
 */
export function ToleranceBar({
  measuredMm,
  requiredMm,
  requiredMaxMm = null,
  label,
  className,
}: {
  measuredMm: number | null
  requiredMm: number | null
  /** Upper end of the range while the material is unresolved. */
  requiredMaxMm?: number | null
  label: string
  className?: string
}) {
  const short = measuredMm !== null && requiredMm !== null && measuredMm < requiredMm
  const range = requiredMm !== null && requiredMaxMm !== null && requiredMaxMm > requiredMm
  const hatch = `tol-hatch-${useId().replaceAll(':', '')}`
  return (
    <svg className={className ? `tol ${className}` : 'tol'} role="img" aria-label={label}>
      <defs>
        <pattern id={hatch} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="5" height="5" className="tol-hatch-bg" />
          <line x1="0" y1="0" x2="0" y2="5" className="tol-hatch-line" />
        </pattern>
      </defs>
      <rect x="0" y={BASE - 5} width="100%" height="5" className="tol-track" />
      {requiredMm !== null && (
        <rect x="0" y={BASE - 5} width={pct(requiredMm)} height="5" fill={`url(#${hatch})`} />
      )}
      {range && (
        <rect
          x={pct(requiredMm!)}
          y={BASE - 5}
          width={pct(requiredMaxMm! - requiredMm!)}
          height="5"
          className="tol-range"
        />
      )}
      <line x1="0" x2="100%" y1={BASE} y2={BASE} className="tol-axis" />
      {TICKS.map((t) => (
        <line
          key={t}
          x1={pct(t)}
          x2={pct(t)}
          y1={BASE}
          y2={BASE + (Math.round(t * 10) % 5 === 0 ? 5 : 2.5)}
          className="tol-tick"
        />
      ))}
      {requiredMm !== null && (
        <line x1={pct(requiredMm)} x2={pct(requiredMm)} y1={BASE - 9} y2={BASE + 6} className="tol-req" />
      )}
      {range && (
        <line
          x1={pct(requiredMaxMm!)}
          x2={pct(requiredMaxMm!)}
          y1={BASE - 9}
          y2={BASE + 6}
          className="tol-req tol-req--max"
        />
      )}
      {measuredMm !== null && (
        <svg x={pct(measuredMm)} y="0" overflow="visible" className={short ? 'tol-pointer is-short' : 'tol-pointer'}>
          <path d={`M-5 ${BASE - 12}h10l-5 7z`} />
          <line x1="0" x2="0" y1={BASE - 6} y2={BASE} />
        </svg>
      )}
    </svg>
  )
}

/** Labels for a ruler: 0.0 to 2.0 mm, evenly spaced. */
export function ToleranceScale({
  className,
  ticks = [0, 0.5, 1, 1.5, 2],
}: {
  className?: string
  ticks?: number[]
}) {
  return (
    <div className={className ? `tol-scale ${className}` : 'tol-scale'} aria-hidden="true">
      {ticks.map((t) => (
        <span key={t}>{t.toFixed(1)}</span>
      ))}
    </div>
  )
}
