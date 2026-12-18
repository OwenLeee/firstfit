export interface Segment {
  text: string
  highlighted: boolean
}

/**
 * Splits text into segments, marking the first exact occurrence of each span.
 * Overlapping spans merge into one; spans that are not found are ignored.
 */
export function highlightSpans(text: string, spans: string[]): Segment[] {
  const ranges: [number, number][] = []
  for (const span of spans) {
    if (!span) continue
    const start = text.indexOf(span)
    if (start >= 0) ranges.push([start, start + span.length])
  }
  ranges.sort((a, b) => a[0] - b[0])

  const merged: [number, number][] = []
  for (const range of ranges) {
    const last = merged[merged.length - 1]
    if (last && range[0] < last[1]) last[1] = Math.max(last[1], range[1])
    else merged.push([range[0], range[1]])
  }

  const segments: Segment[] = []
  let pos = 0
  for (const [start, end] of merged) {
    if (start > pos) segments.push({ text: text.slice(pos, start), highlighted: false })
    segments.push({ text: text.slice(start, end), highlighted: true })
    pos = end
  }
  if (pos < text.length) segments.push({ text: text.slice(pos), highlighted: false })
  return segments
}
