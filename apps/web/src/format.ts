import type { CaseEvent, QcFinding } from './api'

/** Millimetres with two decimals, or an em dash when unknown. */
export function formatMm(mm: number | null): string {
  return mm === null ? '—' : `${mm.toFixed(2)} mm`
}

/**
 * One line for a finding, without its severity: "clearance · 0.60 mm measured
 * vs 1.00 mm required", or for an Rx finding, which measures nothing, its type
 * and what is wrong ("rx conflict · material: …").
 */
export function formatFinding(
  f: Pick<QcFinding, 'type' | 'measuredMm' | 'thresholdMm' | 'detail'>,
): string {
  const type = f.type.replaceAll('_', ' ').toLowerCase()
  if (f.measuredMm !== null) {
    return `${type} · ${formatMm(f.measuredMm)} measured vs ${formatMm(f.thresholdMm)} required`
  }
  return f.detail ? `${type} · ${f.detail.field}: ${f.detail.message}` : type
}

/** QC_FLAGGED -> "QC flagged", READY_FOR_DESIGN -> "Ready for design". */
export function formatStatus(status: string): string {
  const s = status.replaceAll('_', ' ').toLowerCase().replace(/\bqc\b/g, 'QC')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** A technician confirming the Rx material; it may leave the status as it was. */
export function isRxConfirmed(e: Pick<CaseEvent, 'payload'>): boolean {
  return e.payload.kind === 'rx_confirmed'
}

/**
 * One line for an event: "QC running → QC passed", or for an Rx confirm,
 * which leaves the status as it was, "Rx confirmed by <actor>".
 */
export function formatEvent(
  e: Pick<CaseEvent, 'fromStatus' | 'toStatus' | 'actor' | 'payload'>,
): string {
  if (isRxConfirmed(e)) return `Rx confirmed by ${e.actor}`
  const from = e.fromStatus ? formatStatus(e.fromStatus) : '—'
  return `${from} → ${formatStatus(e.toStatus)}`
}

/** 160000 -> "2 min 40 s", 45000 -> "45 s", 3780000 -> "1 h 03 min". */
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) return `${hours} h ${String(minutes).padStart(2, '0')} min`
  if (minutes > 0) return `${minutes} min ${seconds} s`
  return `${seconds} s`
}

/** The first eight characters of a case id, enough to tell cases apart. */
export function shortId(id: string): string {
  return id.slice(0, 8)
}

/** A timestamp in the viewer's locale, as the case list shows it. */
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString()
}
