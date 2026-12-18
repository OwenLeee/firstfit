import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { CaseEvent } from '../api'
import { CaseTimeline } from './CaseTimeline'

const timeline = {
  scanSubmittedAt: '2026-12-17T10:00:00.000Z',
  ingestedAt: '2026-12-17T10:00:05.000Z',
  qcDoneAt: '2026-12-17T10:01:00.000Z',
  notifiedAt: '2026-12-17T10:01:00.000Z',
  decidedAt: null,
}

const rxConfirmed: CaseEvent = {
  seq: 4,
  fromStatus: 'QC_PASSED',
  toStatus: 'QC_PASSED',
  actor: 'Lab technician',
  payload: { kind: 'rx_confirmed', material: 'ZIRCONIA', guarantee: 'ELIGIBLE' },
  prevHash: 'a'.repeat(64),
  hash: 'b'.repeat(64),
  createdAt: '2026-12-17T10:03:00.000Z',
}

describe('CaseTimeline', () => {
  it('shows an Rx confirm as who confirmed it', () => {
    const html = renderToStaticMarkup(
      <CaseTimeline timeline={timeline} events={[rxConfirmed]} />,
    )
    expect(html).toContain('Rx confirmed by Lab technician')
    expect(html).not.toContain('QC passed')
  })
  it('shows no Rx step without one', () => {
    const html = renderToStaticMarkup(
      <CaseTimeline timeline={timeline} events={[]} />,
    )
    expect(html).not.toContain('Rx confirmed')
  })
})
