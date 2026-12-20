import type { CaseEvent, QcFinding } from './api'

/** Millimetres as every mm value shows them: two decimals. */
const mmValue = (mm: number) => mm.toFixed(2)

/** Millimetres with two decimals, or an em dash when unknown. */
export function formatMm(mm: number | null): string {
  return mm === null ? '—' : `${mmValue(mm)} mm`
}

/** A range of millimetres, e.g. "1.00 to 1.50 mm". */
export function formatMmRange(min: number, max: number): string {
  return `${mmValue(min)} to ${mmValue(max)} mm`
}

/**
 * The minimum a case is held to: "1.00 mm", or while the material is
 * unresolved and could still take different minimums, "1.00 to 1.50 mm,
 * depends on material". The case list and the case detail both use it.
 */
export function formatThreshold(
  thresholdMm: number,
  range: { min: number; max: number } | null,
): string {
  if (range && range.min !== range.max) {
    return `${formatMmRange(range.min, range.max)}, depends on material`
  }
  return formatMm(range ? range.min : thresholdMm)
}

const roundTo = (mm: number, decimals: number) =>
  Math.round(mm * 10 ** decimals) / 10 ** decimals

/** The most decimals a measurement is shown with. */
const MAX_DECIMALS = 4

/**
 * A measurement and the minimum it is held to, rounded as they are shown:
 * two decimals, or up to four when two would round a value below the
 * minimum up to it (0.996 against 1.00 shows as 0.996, not 1.00). A value
 * below the minimum always shows below it, so the numbers agree with a flag.
 */
export function shownMm(
  measuredMm: number,
  requiredMm: number,
): { measured: number; required: number; decimals: number } {
  for (let decimals = 2; decimals <= MAX_DECIMALS; decimals++) {
    const measured = roundTo(measuredMm, decimals)
    const required = roundTo(requiredMm, decimals)
    if (measuredMm >= requiredMm || measured < required) {
      return { measured, required, decimals }
    }
  }
  // Closer than four decimals: round down, so it still shows below.
  const scale = 10 ** MAX_DECIMALS
  return {
    measured: Math.floor(measuredMm * scale) / scale,
    required: roundTo(requiredMm, MAX_DECIMALS),
    decimals: MAX_DECIMALS,
  }
}

/** A measurement as shown next to its minimum, without the unit: "0.80", or "0.996" just under 1.00. */
export function formatMeasured(measuredMm: number, requiredMm: number): string {
  const { measured, decimals } = shownMm(measuredMm, requiredMm)
  return measured.toFixed(decimals)
}

/** Measured minus required as shown, signed, e.g. "−0.40 mm" or "+0.20 mm". */
export function formatDeviation(measuredMm: number, requiredMm: number): string {
  const { measured, required, decimals } = shownMm(measuredMm, requiredMm)
  const d = Math.abs(roundTo(measured - required, decimals))
  return `${measuredMm < requiredMm ? '\u2212' : '+'}${d.toFixed(decimals)} mm`
}

/** How far a value falls below the minimum, as shown, e.g. "0.40 mm". */
export function formatShortfall(measuredMm: number, requiredMm: number): string {
  const { measured, required, decimals } = shownMm(measuredMm, requiredMm)
  return `${roundTo(required - measured, decimals).toFixed(decimals)} mm`
}

/** Each finding type in plain words; the one place they are named. */
export const FINDING_LABELS: Record<QcFinding['type'], string> = {
  CLEARANCE: 'Clearance',
  RX_MISSING: 'Rx missing',
  RX_CONFLICT: 'Rx conflict',
  RX_LOW_CONFIDENCE: 'Rx unclear',
}

/**
 * One line for a finding, without its severity: "Clearance · 0.60 mm measured
 * vs 1.00 mm required", or for an Rx finding, which measures nothing, its type
 * and the API's plain words for it ("Rx conflict · The form says …").
 */
export function formatFinding(
  f: Pick<QcFinding, 'type' | 'measuredMm' | 'thresholdMm' | 'text'>,
): string {
  const label = FINDING_LABELS[f.type]
  if (f.measuredMm !== null) {
    return `${label} · ${formatMm(f.measuredMm)} measured vs ${formatMm(f.thresholdMm)} required`
  }
  return f.text ? `${label} · ${f.text}` : label
}

/** QC_FLAGGED -> "QC flagged", READY_FOR_DESIGN -> "Ready for design". */
export function formatStatus(status: string): string {
  const s = status.replaceAll('_', ' ').toLowerCase().replace(/\bqc\b/g, 'QC')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** A technician confirming the Rx; it may leave the status as it was. */
export function isRxConfirmed(e: Pick<CaseEvent, 'payload'>): boolean {
  return e.payload.kind === 'rx_confirmed'
}

/** Payload kind of the two events a check done by hand outside FirstFit writes (generated history only). */
const QC_OUTSIDE_FIRSTFIT = 'qc_outside_firstfit'

/**
 * One line for an event: "QC running → QC passed", or for an Rx confirm,
 * which leaves the status as it was, "Rx confirmed by <actor>". A check done
 * by hand outside FirstFit is named as one, never as a measured QC run.
 */
export function formatEvent(
  e: Pick<CaseEvent, 'fromStatus' | 'toStatus' | 'actor' | 'payload'>,
): string {
  if (isRxConfirmed(e)) return `Rx confirmed by ${e.actor}`
  if (e.payload.kind === QC_OUTSIDE_FIRSTFIT) {
    return e.toStatus === 'QC_PASSED'
      ? 'QC passed — checked by hand outside FirstFit'
      : 'Hand check started'
  }
  const from = e.fromStatus ? formatStatus(e.fromStatus) : '—'
  return `${from} → ${formatStatus(e.toStatus)}`
}

/**
 * 160000 -> "2 min 40 s", 45000 -> "45 s", 3780000 -> "1 h 03 min"; from
 * 48 h on, days and hours: 2507000000 -> "29 d 00 h".
 */
export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  if (hours >= 48) {
    return `${Math.floor(hours / 24)} d ${String(hours % 24).padStart(2, '0')} h`
  }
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

const dateTimeFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

/** A full timestamp in local time, to the second, for a log row or a short one's tooltip: "18 Dec 2026, 17:04:09". */
export function formatDateTime(iso: string): string {
  return dateTimeFormat.format(new Date(iso))
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** A timestamp short enough for a table cell, in local time: "18/12, 00:15". */
export function formatShortDateTime(iso: string): string {
  const d = new Date(iso)
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

const dayTimeFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

/** A day and time in local time, for a record: "18 Dec 2026, 17:04". */
export function formatDayTime(iso: string): string {
  return dayTimeFormat.format(new Date(iso))
}

/** The range the material could still take, when it is still open. */
export function openRange(c: { thresholdRangeMm: { min: number; max: number } | null }) {
  const r = c.thresholdRangeMm
  return r && r.min !== r.max ? r : null
}
