import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { CaseEvent } from '../api'
import { EventLog } from './EventLog'

const base: CaseEvent = {
  seq: 1,
  fromStatus: 'QC_RUNNING',
  toStatus: 'QC_PASSED',
  actor: 'system',
  payload: {},
  prevHash: '0'.repeat(64),
  hash: 'a'.repeat(64),
  createdAt: '2026-12-17T10:00:00.000Z',
}

const rxConfirmed: CaseEvent = {
  ...base,
  seq: 2,
  fromStatus: 'QC_PASSED',
  toStatus: 'QC_PASSED',
  actor: 'Lab technician',
  payload: { kind: 'rx_confirmed', material: 'ZIRCONIA', guarantee: 'ELIGIBLE' },
  prevHash: 'a'.repeat(64),
  hash: 'b'.repeat(64),
}

describe('EventLog', () => {
  it('labels an Rx confirm by its actor, not as a status change', () => {
    const html = renderToStaticMarkup(
      <EventLog events={[base, rxConfirmed]} chain={{ valid: true, brokenAtSeq: null }} />,
    )
    expect(html).toContain('Rx confirmed by Lab technician')
    expect(html).not.toContain('QC passed → QC passed')
    expect(html).toContain('QC running → QC passed')
  })

  it('says the chain verified, or where it broke, with a shape', () => {
    const ok = renderToStaticMarkup(
      <EventLog events={[base, rxConfirmed]} chain={{ valid: true, brokenAtSeq: null }} />,
    )
    expect(ok).toContain('Chain verified')
    expect(ok).toContain('2 events, each hashed with the one before')
    expect(ok).toMatch(/class="chain ok"><svg class="glyph"/)
    const bad = renderToStaticMarkup(
      <EventLog events={[base, rxConfirmed]} chain={{ valid: false, brokenAtSeq: 2 }} />,
    )
    expect(bad).toContain('Chain broken at event #2')
    expect(bad).not.toContain('Chain verified')
  })

  it('names every field after the transition, for the phone card', () => {
    const html = renderToStaticMarkup(
      <EventLog events={[rxConfirmed]} chain={{ valid: true, brokenAtSeq: null }} />,
    )
    const labels = [...html.matchAll(/data-label="([^"]+)"/g)].map((m) => m[1])
    expect(labels).toEqual(['Actor', 'Time', 'Prev hash', 'Hash'])
    expect(html).toContain('<td data-label="Actor">Lab technician</td>')
  })
})
