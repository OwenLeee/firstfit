import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { CaseDetail } from '../api'
import { CaseTimeline } from './CaseTimeline'

type Steps = CaseDetail['timeline']

const start: Steps = [
  { key: 'scan-submitted', label: 'Scan submitted', at: '2026-12-17T10:00:00.000Z' },
  { key: 'ingested', label: 'Ingested', at: '2026-12-17T10:00:05.000Z' },
]

const firstRun: Steps = [
  { key: 'qc-done-3', label: 'QC done', at: '2026-12-17T10:01:00.000Z', runNumber: 1 },
  { key: 'notified-4', label: 'Dentist notified', at: '2026-12-17T10:01:03.000Z', runNumber: 1 },
  { key: 'decided-5', label: 'Decided', at: '2026-12-17T10:02:00.000Z', runNumber: 1 },
]

const rescanned: Steps = [
  ...start,
  ...firstRun,
  { key: 'rescan-6', label: 'Rescan received', at: '2026-12-17T10:30:00.000Z', runNumber: 2 },
  { key: 'qc-done-7', label: 'QC done (rescan)', at: '2026-12-17T10:31:00.000Z', runNumber: 2 },
]

const awaiting: Steps = [
  ...start,
  firstRun[0],
  firstRun[1],
  { key: 'decided-1', label: 'Decided', at: null, runNumber: 1 },
]

describe('CaseTimeline', () => {
  it('lists every step in the order given, each with its own elapsed time', () => {
    const html = renderToStaticMarkup(<CaseTimeline timeline={rescanned} />)
    const labels = [
      'Scan submitted',
      'Ingested',
      'QC done',
      'Dentist notified',
      'Decided',
      'Rescan received',
      'QC done (rescan)',
    ]
    const positions = labels.map((l) => html.indexOf(`<strong>${l}</strong>`))
    expect(positions.every((p) => p >= 0)).toBe(true)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
    expect(html).toContain('QC done</strong><span class="t num">1 min 0 s</span>')
    expect(html).toContain(
      'QC done (rescan)</strong><span class="t num">31 min 0 s</span>',
    )
  })

  it('shows the step the case waits for, and ticks only then', () => {
    const html = renderToStaticMarkup(<CaseTimeline timeline={awaiting} />)
    expect(html.match(/>waiting</g)).toHaveLength(1)
    expect(html).toContain(
      'class="pending"><strong>Decided</strong><span class="t num">waiting</span>',
    )
    expect(html).toContain('since scan')
  })

  it('shows no live counter when nothing is waiting', () => {
    const html = renderToStaticMarkup(<CaseTimeline timeline={rescanned} />)
    expect(html).not.toContain('waiting')
    expect(html).not.toContain('since scan')
  })

  it('keeps an Rx confirm after the notification it followed', () => {
    const timeline: Steps = [
      ...start,
      firstRun[0],
      firstRun[1],
      { key: 'rx-confirmed-5', label: 'Rx confirmed by Lab technician', at: '2026-12-17T10:01:30.000Z', runNumber: 1 },
      { key: 'decided-1', label: 'Decided', at: null, runNumber: 1 },
    ]
    const html = renderToStaticMarkup(<CaseTimeline timeline={timeline} />)
    const at = (l: string) => html.indexOf(`<strong>${l}</strong>`)
    expect(at('Dentist notified')).toBeLessThan(
      at('Rx confirmed by Lab technician'),
    )
    expect(at('Rx confirmed by Lab technician')).toBeLessThan(at('Decided'))
  })

  it('counts from now while the scan itself has no time yet', () => {
    const html = renderToStaticMarkup(
      <CaseTimeline
        timeline={[{ key: 'scan-submitted', label: 'Scan submitted', at: null }]}
      />,
    )
    expect(html).toContain('since scan 0 s')
  })
})
