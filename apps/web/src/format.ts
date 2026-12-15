/** Millimetres with two decimals, or an em dash when unknown. */
export function formatMm(mm: number | null): string {
  return mm === null ? '—' : `${mm.toFixed(2)} mm`
}

/** QC_FLAGGED -> "QC flagged", READY_FOR_DESIGN -> "Ready for design". */
export function formatStatus(status: string): string {
  const s = status.replaceAll('_', ' ').toLowerCase().replace(/\bqc\b/g, 'QC')
  return s.charAt(0).toUpperCase() + s.slice(1)
}
