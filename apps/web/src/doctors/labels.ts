import type { DoctorDetail, DoctorPeriod } from '../api'

type Material = DoctorDetail['flagMix']['byMaterial'][number]['material']

/** A share as a whole percent: 0.836 -> "84%". */
export function formatPct(share: number): string {
  return `${Math.round(share * 100)}%`
}

/** An adjusted rate, and the lab rate it is read against: one decimal place, 0.8367 -> "83.7%". */
export function formatRatePct(share: number): string {
  return `${(share * 100).toFixed(1)}%`
}

/** US dollars to the cent: 85.375 -> "$85.38", 140 -> "$140.00". */
export function formatUsd(usd: number): string {
  return `$${usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export const MATERIAL_LABELS: Record<NonNullable<Material>, string> = {
  ZIRCONIA: 'Zirconia',
  LITHIUM_DISILICATE: 'Lithium disilicate',
  PFM: 'PFM',
  FULL_METAL: 'Full metal',
  OTHER: 'Other',
}

export function materialLabel(m: Material): string {
  return m === null ? 'Not recorded' : MATERIAL_LABELS[m]
}

export const PERIODS: { key: DoctorPeriod; label: string }[] = [
  { key: '90d', label: 'Last 90 days' },
  { key: 'all', label: 'All' },
]

/** The period in the URL (`?period=all`); anything else is the default, the last 90 days. */
export function readPeriod(params: URLSearchParams): DoctorPeriod {
  return params.get('period') === 'all' ? 'all' : '90d'
}

/** The search string for a period, leaving out the default. */
export function periodSearch(period: DoctorPeriod): string {
  return period === 'all' ? '?period=all' : ''
}

/**
 * Every dentist is synthetic; their cases are generated history apart from
 * any sent in live through the scanner portal, which the count says.
 */
export function provenance(cases: number, live: number): string {
  if (cases === 0) return 'Synthetic dentist. No cases in the period.'
  const noun = cases === 1 ? 'case' : 'cases'
  if (live === 0) {
    return cases === 1
      ? 'Synthetic dentist. The 1 case in the period is generated history.'
      : `Synthetic dentist. All ${cases} ${noun} in the period are generated history.`
  }
  if (live === cases) {
    return cases === 1
      ? 'Synthetic dentist. The 1 case in the period is live.'
      : `Synthetic dentist. All ${cases} ${noun} in the period are live.`
  }
  const generated = cases - live
  return `Synthetic dentist. ${generated} of ${cases} ${noun} in the period ${generated === 1 ? 'is' : 'are'} generated history; ${live} ${live === 1 ? 'is' : 'are'} live.`
}
