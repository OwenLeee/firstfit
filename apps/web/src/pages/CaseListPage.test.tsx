import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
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
]

globalThis.fetch = (async () =>
  new Response(JSON.stringify(cases), {
    status: 200,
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
  it('shows the short id and the created time, and links to the case', async () => {
    await renderPage()
    const link = screen.getByRole('link', { name: 'abcdef12' })
    expect(link.getAttribute('href')).toBe(`/lab/cases/${base.id}`)
    expect(
      within(rowOf('abcdef12')).getByText(
        new Date(base.createdAt).toLocaleString(),
      ),
    ).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: 'Created' })).toBeTruthy()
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
    expect(within(rowOf('12345678')).getByText('Pending Rx confirmation')).toBeTruthy()
    expect(within(rowOf('9999aaaa')).getAllByRole('cell')[4].textContent).toBe('—')
    expect(
      within(rowOf('bbbbcccc')).getByText('Not covered: clearance at tooth 36'),
    ).toBeTruthy()
  })
})
