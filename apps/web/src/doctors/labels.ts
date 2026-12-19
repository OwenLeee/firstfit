import type { DoctorDetail, DoctorPeriod } from '../api'

type Material = DoctorDetail['flagMix']['byMaterial'][number]['material']

/** A share as a whole percent: 0.836 -> "84%". */
export function formatPct(share: number): string {
  return `${Math.round(share * 100)}%`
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
