import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { CaseDetail, QcFinding } from '../api'
import { FindingsList } from './FindingsList'

const clearance: QcFinding = {
  id: '00000000-0000-4000-8000-000000000001',
  type: 'CLEARANCE',
  measuredMm: 0.62,
  thresholdMm: 1,
  severity: 'MEDIUM',
  point: [1, 2, 3],
  detail: null,
  text: null,
}

const rxConflict: QcFinding = {
  id: '00000000-0000-4000-8000-000000000002',
  type: 'RX_CONFLICT',
  measuredMm: null,
  thresholdMm: null,
  severity: 'LOW',
  point: null,
  detail: {
    field: 'material',
    message:
      "structured material 'lithium_disilicate' differs from notes 'zirconia'",
  },
  text: 'The form says lithium disilicate (e.max) but the notes say zirconia.',
}

const rxUnclear: QcFinding = {
  ...rxConflict,
  id: '00000000-0000-4000-8000-000000000003',
  type: 'RX_LOW_CONFIDENCE',
  detail: {
    field: 'material',
    message: "material 'full_metal' read from notes with confidence 0.40",
  },
  text: 'The notes seem to say full-metal, but not clearly enough to be sure.',
}

describe('FindingsList', () => {
  it('shows each Rx finding in the plain words the API gives', () => {
    render(<FindingsList findings={[clearance, rxConflict, rxUnclear]} />)
    const items = screen.getAllByRole('listitem').map((li) => li.textContent)
    expect(items).toEqual([
      'Clearance · 0.62 mm measured vs 1.00 mm required · Medium severity',
      'Rx conflict · The form says lithium disilicate (e.max) but the notes say zirconia. · Low severity',
      'Rx unclear · The notes seem to say full-metal, but not clearly enough to be sure. · Low severity',
    ])
  })

  it('renders no underscore id anywhere', () => {
    const { container } = render(
      <FindingsList findings={[clearance, rxConflict, rxUnclear]} />,
    )
    expect(container.textContent).not.toContain('_')
    expect(container.textContent).not.toMatch(/rx conflict|structured/)
  })

  it('says when there are none', () => {
    render(<FindingsList findings={[]} />)
    expect(screen.getByText('No findings.')).toBeTruthy()
  })

  it('marks an Rx conflict resolved once the lab confirmed the field, with when', () => {
    const rx = {
      confirmedBy: 'Lab technician',
      merge: {
        issues: [
          {
            type: 'rx_conflict',
            field: 'material',
            detail: '',
            text: 'Confirmed: Zirconia · Technician',
            settled: true,
          },
        ],
      },
    } as unknown as NonNullable<CaseDetail['rx']>
    const events = [
      {
        seq: 4,
        fromStatus: 'PENDING_REVIEW',
        toStatus: 'PENDING_REVIEW',
        actor: 'Lab technician',
        payload: { kind: 'rx_confirmed', fields: { material: 'ZIRCONIA' } },
        prevHash: '',
        hash: '',
        createdAt: '2026-12-17T10:05:00.000Z',
      },
    ] as CaseDetail['events']
    render(
      <FindingsList findings={[clearance, rxConflict, rxUnclear]} rx={rx} events={events} />,
    )
    const items = screen.getAllByRole('listitem')
    expect(items[1].className).toBe('f-resolved')
    expect(items[1].textContent).toContain(
      'Resolved · Confirmed: Zirconia · Technician · ',
    )
    expect(items[1].querySelector('time')?.getAttribute('datetime')).toBe(
      '2026-12-17T10:05:00.000Z',
    )
    // The material conflict is settled; the clearance finding is not an Rx issue.
    expect(items[0].className).not.toBe('f-resolved')
    expect(items[2].className).not.toBe('f-resolved')
  })

  it('leaves an unsettled Rx finding open', () => {
    const rx = {
      merge: {
        issues: [
          { type: 'rx_conflict', field: 'material', detail: '', text: 'x', settled: false },
        ],
      },
    } as unknown as NonNullable<CaseDetail['rx']>
    render(<FindingsList findings={[rxConflict]} rx={rx} />)
    expect(screen.getByRole('listitem').className).not.toBe('f-resolved')
    expect(screen.queryByText(/Resolved/)).toBeNull()
  })
})
