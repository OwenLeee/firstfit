import { describe, expect, it } from 'vitest'
import {
  formatDeviation,
  formatElapsed,
  formatEvent,
  formatFinding,
  formatShortDateTime,
  formatThreshold,
} from './format'

describe('formatThreshold', () => {
  it('shows the threshold applied once the material is known', () => {
    expect(formatThreshold(1, null)).toBe('1.00 mm')
  })
  it('says the threshold depends on the material while it is unresolved', () => {
    expect(formatThreshold(1, { min: 1, max: 1.5 })).toBe(
      '1.00 to 1.50 mm, depends on material',
    )
  })
  it('shows one value when every possible material has the same threshold', () => {
    expect(formatThreshold(1, { min: 1.5, max: 1.5 })).toBe('1.50 mm')
  })
})

describe('formatDeviation', () => {
  it('signs the gap with a true minus when short', () => {
    expect(formatDeviation(0.6, 1)).toBe('\u22120.40 mm')
  })
  it('signs a margin with a plus', () => {
    expect(formatDeviation(1.2, 1)).toBe('+0.20 mm')
  })
  it('shows zero as a plus', () => {
    expect(formatDeviation(1, 1)).toBe('+0.00 mm')
  })
})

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
    text: null,
  }
  it('shows measured against required for a clearance finding', () => {
    expect(
      formatFinding({
        ...finding,
        type: 'CLEARANCE',
        measuredMm: 0.6,
        thresholdMm: 1,
      }),
    ).toBe('Clearance · 0.60 mm measured vs 1.00 mm required')
  })
  it('shows the plain type label and the plain text for an Rx finding', () => {
    expect(
      formatFinding({
        ...finding,
        type: 'RX_CONFLICT',
        text: 'The form says PFM but the notes say zirconia.',
      }),
    ).toBe('Rx conflict · The form says PFM but the notes say zirconia.')
  })
  it('shows the type label alone when there is nothing else', () => {
    expect(formatFinding({ ...finding, type: 'RX_LOW_CONFIDENCE' })).toBe(
      'Rx unclear',
    )
    expect(formatFinding({ ...finding, type: 'RX_MISSING' })).toBe(
      'Rx missing',
    )
  })
})

describe('formatEvent', () => {
  const event = {
    fromStatus: 'QC_PASSED' as const,
    toStatus: 'QC_PASSED' as const,
    actor: 'Lab technician',
    payload: { kind: 'rx_confirmed', material: 'ZIRCONIA', guarantee: 'ELIGIBLE' },
  }
  it('labels an Rx confirm by who did it, not as a status change', () => {
    expect(formatEvent(event)).toBe('Rx confirmed by Lab technician')
  })
  it('labels a status change by its two statuses', () => {
    expect(
      formatEvent({
        ...event,
        fromStatus: 'QC_RUNNING',
        toStatus: 'QC_PASSED',
        payload: {},
      }),
    ).toBe('QC running → QC passed')
  })
  it('labels the first event with a dash for its origin', () => {
    expect(
      formatEvent({ ...event, fromStatus: null, toStatus: 'RECEIVED', payload: {} }),
    ).toBe('— → Received')
  })
})

describe('formatShortDateTime', () => {
  it('shows day/month and the 24-hour local time, zero-padded', () => {
    expect(formatShortDateTime(new Date(2026, 11, 18, 0, 15).toISOString())).toBe(
      '18/12, 00:15',
    )
    expect(formatShortDateTime(new Date(2026, 2, 4, 9, 5).toISOString())).toBe(
      '04/03, 09:05',
    )
  })
})
