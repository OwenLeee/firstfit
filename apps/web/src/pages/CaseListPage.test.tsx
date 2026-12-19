import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import type { CaseSummary } from '../api'

const base: CaseSummary = {
  id: 'abcdef12-0000-4000-8000-000000000001',
  status: 'READY_FOR_DESIGN',
  toothFdi: 36,
  doctorName: 'Dr Lee',
  guaranteeStatus: 'ELIGIBLE',
  minClearanceMm: 0.8,
  thresholdMm: 0.5,
  qcError: null,
  approvalMode: null,
  createdAt: '2026-03-04T09:15:00.000Z',
  updatedAt: '2026-03-04T09:20:00.000Z',
  thresholdRangeMm: null,
}

const cases: CaseSummary[] = [
  base,
  {
    ...base,
    id: '12345678-0000-4000-8000-000000000002',
    guaranteeStatus: 'PENDING_RX',
    createdAt: '2026-03-05T10:00:00.000Z',
  },
  {
    ...base,
    id: '9999aaaa-0000-4000-8000-000000000003',
    status: 'QC_RUNNING',
    guaranteeStatus: 'NOT_APPLICABLE',
    minClearanceMm: null,
  },
  {
    ...base,
    id: 'bbbbcccc-0000-4000-8000-000000000004',
    guaranteeStatus: 'EXCLUDED',
  },
  {
    ...base,
    id: 'ddddeeee-0000-4000-8000-000000000005',
    status: 'RX_REVIEW',
    guaranteeStatus: 'NOT_APPLICABLE',
    minClearanceMm: 1.2,
    thresholdMm: 1,
    thresholdRangeMm: { min: 1, max: 1.5 },
  },
  {
    ...base,
    id: 'eeeeffff-0000-4000-8000-000000000006',
    status: 'QC_FLAGGED',
    guaranteeStatus: 'NOT_APPLICABLE',
    minClearanceMm: 0.996,
    thresholdMm: 1,
  },
]

const net = { status: 200 }
globalThis.fetch = (async () =>
  new Response(JSON.stringify(net.status === 200 ? cases : {}), {
    status: net.status,
    headers: { 'content-type': 'application/json' },
  })) as typeof fetch

const { CaseListPage } = await import('./CaseListPage')

async function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CaseListPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  await screen.findByText('abcdef12')
}

const rowOf = (id: string) => screen.getByText(id).closest('tr') as HTMLElement

describe('CaseListPage rows', () => {
  it('shows the short id and links to the case', async () => {
    await renderPage()
    const link = screen.getByRole('link', { name: 'abcdef12' })
    expect(link.getAttribute('href')).toBe(`/lab/cases/${base.id}`)
  })

  it('has every column, with short headers', async () => {
    await renderPage()
    const table = screen.getAllByRole('table')[0]
    // Accessible names, in order: the clearance header also carries a
    // visual-only 0 to 2 mm scale for the rulers below it.
    const headers = within(table).getAllByRole('columnheader')
    const names = [
      'Case',
      'Status',
      'Doctor',
      'Tooth',
      'Guarantee',
      'Min clearance',
      'Threshold',
      'Created',
      'Updated',
    ]
    expect(headers).toHaveLength(names.length)
    names.forEach((name, i) => {
      expect(within(table).getByRole('columnheader', { name })).toBe(headers[i])
    })
    expect(
      within(table).getByRole('columnheader', { name: 'Tooth' }).title,
    ).toBe('FDI tooth number')
  })

  it('shows created and updated as a short date on one line, the full date on hover', async () => {
    await renderPage()
    const cells = within(rowOf('abcdef12')).getAllByRole('cell')
    for (const [cell, iso] of [
      [cells[7], base.createdAt],
      [cells[8], base.updatedAt],
    ] as const) {
      expect(cell.textContent).toMatch(/^\d{2}\/\d{2}, \d{2}:\d{2}$/)
      expect(cell.classList.contains('nowrap')).toBe(true)
      const time = cell.querySelector('time')
      expect(time?.getAttribute('datetime')).toBe(iso)
      expect(time?.title).toBe(new Date(iso).toLocaleString())
    }
  })

  it('scrolls the table sideways and keeps doctor names whole', async () => {
    await renderPage()
    const table = screen.getAllByRole('table')[0]
    expect(table.parentElement?.classList.contains('table-scroll')).toBe(true)
    const doctor = within(rowOf('abcdef12')).getByText('Dr Lee')
    expect(doctor.classList.contains('nowrap')).toBe(true)
    const badge = within(rowOf('abcdef12')).getByText('FirstFit Guaranteed')
    expect(badge.classList.contains('badge')).toBe(true)
  })

  it('keeps millimetre values on one line', async () => {
    await renderPage()
    const cells = within(rowOf('abcdef12')).getAllByRole('cell')
    for (const cell of [cells[5], cells[6]]) {
      expect(cell.textContent).toMatch(/ mm$/)
      expect(cell.classList.contains('nowrap')).toBe(true)
    }
  })

  it('gives each row its own link', async () => {
    await renderPage()
    const hrefs = screen
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'))
    expect(new Set(hrefs).size).toBe(cases.length)
  })

  it('shows the guarantee in the column for each state', async () => {
    await renderPage()
    expect(within(rowOf('abcdef12')).getByText('FirstFit Guaranteed')).toBeTruthy()
    expect(within(rowOf('12345678')).getByText('Pending Rx')).toBeTruthy()
    expect(within(rowOf('9999aaaa')).getAllByRole('cell')[4].textContent).toBe('—')
    expect(
      within(rowOf('bbbbcccc')).getByText('Excluded'),
    ).toBeTruthy()
  })

  it('shows the range, not the default, while the material is unresolved', async () => {
    await renderPage()
    const cells = within(rowOf('ddddeeee')).getAllByRole('cell')
    expect(cells[6].textContent).toBe('1.00 to 1.50 mm, depends on material')
    expect(
      within(cells[5]).getByRole('img').getAttribute('aria-label'),
    ).toBe('1.20 mm measured; required 1.00 to 1.50 mm, depends on material')
  })

  it('shows a clearance just under the minimum as under it', async () => {
    await renderPage()
    const cell = within(rowOf('eeeeffff')).getAllByRole('cell')[5]
    expect(cell.textContent).toBe('0.996 mm')
    expect(within(cell).getByRole('img').getAttribute('aria-label')).toBe(
      '0.996 mm measured; required 1.00 mm',
    )
  })

  it('shows a passing clearance with two decimals', async () => {
    await renderPage()
    const cell = within(rowOf('abcdef12')).getAllByRole('cell')[5]
    expect(cell.textContent).toBe('0.80 mm')
    expect(within(cell).getByRole('img').getAttribute('aria-label')).toBe(
      '0.80 mm measured; required 0.50 mm',
    )
  })

  it('marks each status with its word and a shape', async () => {
    await renderPage()
    const stamp = within(rowOf('9999aaaa')).getByText('QC running')
    expect(stamp.classList.contains('stamp')).toBe(true)
    expect(stamp.querySelector('svg.glyph')).toBeTruthy()
  })
})

describe('CaseListPage when the list fails to load', () => {
  it('says so and offers to try again', async () => {
    net.status = 500
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <CaseListPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Loading cases failed',
    )
    net.status = 200
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('abcdef12')).toBeTruthy()
  })
})
