import { describe, expect, it } from 'vitest'
import { highlightSpans } from './highlight'

describe('highlightSpans', () => {
  it('splits the text around each span', () => {
    expect(highlightSpans('#36 FCZ, A2', ['FCZ', 'A2'])).toEqual([
      { text: '#36 ', highlighted: false },
      { text: 'FCZ', highlighted: true },
      { text: ', ', highlighted: false },
      { text: 'A2', highlighted: true },
    ])
  })

  it('ignores spans that are not in the text', () => {
    expect(highlightSpans('FCZ crown', ['PFM', 'FCZ'])).toEqual([
      { text: 'FCZ', highlighted: true },
      { text: ' crown', highlighted: false },
    ])
  })

  it('merges overlapping spans', () => {
    expect(highlightSpans('full contour zirconia', ['full contour', 'contour zirconia'])).toEqual([
      { text: 'full contour zirconia', highlighted: true },
    ])
  })

  it('marks only the first occurrence', () => {
    const out = highlightSpans('A2 then A2', ['A2'])
    expect(out.filter((s) => s.highlighted)).toHaveLength(1)
    expect(out[0]).toEqual({ text: 'A2', highlighted: true })
  })

  it('returns the whole text when nothing matches', () => {
    expect(highlightSpans('hello', [])).toEqual([{ text: 'hello', highlighted: false }])
    expect(highlightSpans('', ['x'])).toEqual([])
  })
})
