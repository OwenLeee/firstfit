/** Millimetres with two decimals, or an em dash when unknown. */
export function formatMm(mm: number | null): string {
  return mm === null ? '—' : `${mm.toFixed(2)} mm`
}

/** QC_FLAGGED -> "QC flagged", READY_FOR_DESIGN -> "Ready for design". */
export function formatStatus(status: string): string {
  const s = status.replaceAll('_', ' ').toLowerCase().replace(/\bqc\b/g, 'QC')
  return s.charAt(0).toUpperCase() + s.slice(1)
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
