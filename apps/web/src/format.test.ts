import { describe, expect, it } from 'vitest'
import { formatElapsed, formatFinding } from './format'

describe('formatElapsed', () => {
  it('formats minutes and seconds', () => {
    expect(formatElapsed(160_000)).toBe('2 min 40 s')
  })
  it('formats seconds alone', () => {
    expect(formatElapsed(45_000)).toBe('45 s')
  })
  it('formats hours and zero-padded minutes', () => {
    expect(formatElapsed(3_780_000)).toBe('1 h 03 min')
  })
  it('clamps negative durations', () => {
    expect(formatElapsed(-5)).toBe('0 s')
  })
})

describe('formatFinding', () => {
  const finding = {
    measuredMm: null,
    thresholdMm: null,
    detail: null,
  }
  it('shows measured against required for a clearance finding', () => {
    expect(
      formatFinding({
        ...finding,
        type: 'CLEARANCE',
        measuredMm: 0.6,
        thresholdMm: 1,
      }),
    ).toBe('clearance · 0.60 mm measured vs 1.00 mm required')
  })
  it('shows the type and detail for an Rx finding without values', () => {
    expect(
      formatFinding({
        ...finding,
        type: 'RX_CONFLICT',
        detail: { field: 'material', message: 'Notes say FCZ, form says PFM' },
      }),
    ).toBe('rx conflict · material: Notes say FCZ, form says PFM')
  })
  it('shows the type alone when there is nothing else', () => {
    expect(formatFinding({ ...finding, type: 'RX_LOW_CONFIDENCE' })).toBe(
      'rx low confidence',
    )
  })
})
