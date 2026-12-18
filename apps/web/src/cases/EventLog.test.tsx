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
})
