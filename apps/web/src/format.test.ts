import { describe, expect, it } from 'vitest'
import {
  formatDateTime,
  formatDayTime,
  formatDeviation,
  formatElapsed,
  formatEvent,
  formatFinding,
  formatMeasured,
  formatShortDateTime,
  formatShortfall,
  formatThreshold,
  shownMm,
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
  it('never signs a value below the minimum with a plus', () => {
    expect(formatDeviation(0.996, 1)).toBe('\u22120.004 mm')
    expect(formatDeviation(0.9999, 1)).toBe('\u22120.0001 mm')
  })
  it('keeps two decimals for a value just above the minimum', () => {
    expect(formatDeviation(1.004, 1)).toBe('+0.00 mm')
  })
})

describe('shownMm', () => {
  it('shows two decimals when they tell the values apart', () => {
    expect(shownMm(0.6, 1)).toEqual({ measured: 0.6, required: 1, decimals: 2 })
    expect(shownMm(1.004, 1)).toEqual({ measured: 1, required: 1, decimals: 2 })
  })
  it('shows more decimals when two would round a failing value up to the minimum', () => {
    expect(shownMm(0.996, 1)).toEqual({ measured: 0.996, required: 1, decimals: 3 })
    expect(shownMm(0.9996, 1)).toEqual({ measured: 0.9996, required: 1, decimals: 4 })
  })
  it('keeps a failing value below the minimum however close it is', () => {
    const shown = shownMm(0.99999, 1)
    expect(shown.measured).toBeLessThan(shown.required)
    expect(shown.decimals).toBe(4)
  })
})

describe('formatShortfall', () => {
  it('is the gap between the values as shown', () => {
    expect(formatShortfall(0.6, 1)).toBe('0.40 mm')
    expect(formatShortfall(0.996, 1)).toBe('0.004 mm')
    expect(formatShortfall(0.99999, 1)).toBe('0.0001 mm')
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
  it('keeps hours and minutes just under 48 h', () => {
    expect(formatElapsed((47 * 60 + 59) * 60_000)).toBe('47 h 59 min')
  })
  it('switches to days and hours at 48 h and over', () => {
    expect(formatElapsed(48 * 3_600_000)).toBe('2 d 00 h')
    expect(formatElapsed((696 * 60 + 22) * 60_000)).toBe('29 d 00 h')
    expect(formatElapsed((711 * 60 + 56) * 60_000)).toBe('29 d 15 h')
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
  it('names a check done by hand outside FirstFit, not a QC run', () => {
    const outside = { kind: 'qc_outside_firstfit', note: 'Checked by hand; no FirstFit QC run' }
    expect(
      formatEvent({ ...event, fromStatus: 'RECEIVED', toStatus: 'QC_RUNNING', payload: outside }),
    ).toBe('Hand check started')
    expect(
      formatEvent({ ...event, fromStatus: 'QC_RUNNING', toStatus: 'QC_PASSED', payload: outside }),
    ).toBe('QC passed — checked by hand outside FirstFit')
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

describe('formatMeasured', () => {
  it('shows a passing or clearly failing value with two decimals', () => {
    expect(formatMeasured(1.4, 1)).toBe('1.40')
    expect(formatMeasured(1.004, 1)).toBe('1.00')
    expect(formatMeasured(0.6, 1)).toBe('0.60')
  })
  it('shows a value just under the minimum with the decimals that keep it under', () => {
    expect(formatMeasured(0.996, 1)).toBe('0.996')
  })
})

describe('formatDayTime', () => {
  it('formatDayTime gives "18 Dec 2026, 17:04"', () => {
    expect(formatDayTime(new Date(2026, 11, 18, 17, 4).toISOString())).toBe(
      '18 Dec 2026, 17:04',
    )
  })
})

describe('formatDateTime', () => {
  it('gives the day and the 24-hour local time to the second, whatever the locale', () => {
    expect(formatDateTime(new Date(2026, 11, 19, 17, 38, 24).toISOString())).toBe(
      '19 Dec 2026, 17:38:24',
    )
    expect(formatDateTime(new Date(2026, 2, 4, 9, 5, 7).toISOString())).toBe('4 Mar 2026, 09:05:07')
  })
})
