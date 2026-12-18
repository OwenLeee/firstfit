import { describe, expect, it } from 'vitest'
import { highlightSpans, type Mention } from './highlight'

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

  describe('with material mentions', () => {
    const mention = (
      start: number,
      end: number,
      text: string,
      materialName: string,
    ): Mention => ({ start, end, text, materialName })

    it('highlights a mention the evidence did not cover, naming its material', () => {
      const notes = 'zirc pls, form says e.max'
      expect(
        highlightSpans(notes, ['zirc'], [
          mention(0, 4, 'zirc', 'zirconia'),
          mention(20, 25, 'e.max', 'lithium disilicate (e.max)'),
        ]),
      ).toEqual([
        { text: 'zirc', highlighted: true, title: 'zirconia' },
        { text: ' pls, form says ', highlighted: false },
        { text: 'e.max', highlighted: true, title: 'lithium disilicate (e.max)' },
      ])
    })

    it('merges a mention with the evidence span it overlaps', () => {
      expect(
        highlightSpans('#36 full-contour zirconia crown', ['zirconia crown'], [
          mention(4, 25, 'full-contour zirconia', 'zirconia'),
        ]),
      ).toEqual([
        { text: '#36 ', highlighted: false },
        {
          text: 'full-contour zirconia crown',
          highlighted: true,
          title: 'zirconia',
        },
      ])
    })

    it('names every material in a merged range once', () => {
      expect(
        highlightSpans('emax zirc', ['emax zirc'], [
          mention(0, 4, 'emax', 'lithium disilicate (e.max)'),
          mention(5, 9, 'zirc', 'zirconia'),
        ]),
      ).toEqual([
        {
          text: 'emax zirc',
          highlighted: true,
          title: 'lithium disilicate (e.max), zirconia',
        },
      ])
    })

    it('marks every mention, not only the first occurrence', () => {
      const out = highlightSpans('FCZ, FCZ', [], [
        mention(0, 3, 'FCZ', 'zirconia'),
        mention(5, 8, 'FCZ', 'zirconia'),
      ])
      expect(out.filter((s) => s.highlighted)).toHaveLength(2)
    })

    it('reads the offsets as code points, so text after an emoji lines up', () => {
      // The engine counts the emoji as one character; JavaScript as two.
      expect(
        highlightSpans('🦷 FCZ', [], [mention(2, 5, 'FCZ', 'zirconia')]),
      ).toEqual([
        { text: '🦷 ', highlighted: false },
        { text: 'FCZ', highlighted: true, title: 'zirconia' },
      ])
    })

    it('ignores a mention whose text is not at its offsets', () => {
      expect(
        highlightSpans('#36 FCZ', ['FCZ'], [mention(0, 3, 'FCZ', 'zirconia')]),
      ).toEqual([
        { text: '#36 ', highlighted: false },
        { text: 'FCZ', highlighted: true },
      ])
    })

    it('highlights only the evidence when there are no mentions', () => {
      expect(highlightSpans('#36 FCZ', ['FCZ'], [])).toEqual([
        { text: '#36 ', highlighted: false },
        { text: 'FCZ', highlighted: true },
      ])
    })
  })
})
