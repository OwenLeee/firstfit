export interface Segment {
  text: string
  highlighted: boolean
  /** The materials the highlighted text names, when it names any. */
  title?: string
}

/** A term in the notes that names a material, as the API reports it. */
export interface Mention {
  /** Offsets in Unicode code points, as the engine counts them. */
  start: number
  end: number
  text: string
  materialName: string
}

interface Range {
  start: number
  end: number
  names: string[]
}

/** Maps each code point offset in the text to its UTF-16 index. */
function codePointIndex(text: string): number[] {
  const index: number[] = []
  let i = 0
  for (const ch of text) {
    index.push(i)
    i += ch.length
  }
  index.push(i)
  return index
}

/**
 * Splits text into segments, marking the first exact occurrence of each
 * evidence span and every material mention (titled with its material).
 * Overlapping ranges merge into one; spans that are not found and mentions
 * whose text is not at their offsets are ignored.
 */
export function highlightSpans(
  text: string,
  spans: string[],
  mentions: Mention[] = [],
): Segment[] {
  const ranges: Range[] = []
  for (const span of spans) {
    if (!span) continue
    const start = text.indexOf(span)
    if (start >= 0) ranges.push({ start, end: start + span.length, names: [] })
  }
  const index = mentions.length > 0 ? codePointIndex(text) : []
  for (const m of mentions) {
    const start = index[m.start]
    const end = index[m.end]
    if (start === undefined || end === undefined) continue
    if (text.slice(start, end) !== m.text) continue
    ranges.push({ start, end, names: [m.materialName] })
  }
  ranges.sort((a, b) => a.start - b.start)

  const merged: Range[] = []
  for (const range of ranges) {
    const last = merged[merged.length - 1]
    if (last && range.start < last.end) {
      last.end = Math.max(last.end, range.end)
      for (const name of range.names) {
        if (!last.names.includes(name)) last.names.push(name)
      }
    } else merged.push({ ...range, names: [...range.names] })
  }

  const segments: Segment[] = []
  let pos = 0
  for (const { start, end, names } of merged) {
    if (start > pos) segments.push({ text: text.slice(pos, start), highlighted: false })
    const segment: Segment = { text: text.slice(start, end), highlighted: true }
    if (names.length > 0) segment.title = names.join(', ')
    segments.push(segment)
    pos = end
  }
  if (pos < text.length) segments.push({ text: text.slice(pos), highlighted: false })
  return segments
}
