import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formatDateTime } from '../format'

const net = vi.hoisted(() => ({
  posts: [] as string[],
  release: (() => {}) as () => void,
  cases: [] as Record<string, unknown>[],
  rescanFails: null as string | null,
  listGets: 0,
  listFails: false,
  listQuery: '',
}))

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })

const scenarios = [
  { key: 'clean', label: 'Clean margin', doctorName: 'Dr Lee' },
]
const held = {
  id: 'case-1-aaaa-bbbb',
  status: 'ON_HOLD',
  toothFdi: 36,
  doctorName: 'Dr Lee',
  createdAt: '2026-03-04T09:15:00.000Z',
}

globalThis.fetch = (async (input: Request) => {
  const url = new URL(input.url)
  if (input.method === 'POST') {
    net.posts.push(url.pathname)
    await new Promise<void>((resolve) => (net.release = resolve))
    if (net.rescanFails) {
      return new Response(JSON.stringify({ message: net.rescanFails }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response(null, { status: 201 })
  }
  if (url.pathname.endsWith('/intake/scenarios')) return json(scenarios)
  net.listGets += 1
  net.listQuery = url.search
  if (net.listFails) return new Response(null, { status: 500 })
  return json({
    items: net.cases,
    total: net.cases.length,
    page: 1,
    pageSize: 100,
    reviewTotal: 0,
  })
}) as typeof fetch

const { PortalPage } = await import('./PortalPage')

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PortalPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('PortalPage on-hold rows', () => {
  beforeEach(() => {
    net.cases = [
      held,
      {
        ...held,
        id: 'case-2-cccc-dddd',
        createdAt: '2026-03-05T16:45:00.000Z',
      },
    ]
  })

  it('tells two on-hold cases apart by short id and created time', async () => {
    renderPage()
    const rows = await screen.findAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toContain('case-1-a')
    expect(rows[0].textContent).toContain(
      formatDateTime(held.createdAt),
    )
    expect(rows[1].textContent).toContain('case-2-c')
    expect(rows[1].textContent).toContain(
      formatDateTime('2026-03-05T16:45:00.000Z'),
    )
    expect(rows[0].textContent).not.toBe(rows[1].textContent)
  })

  it('asks the API for the cases on hold', async () => {
    renderPage()
    await screen.findAllByRole('listitem')
    expect(Object.fromEntries(new URLSearchParams(net.listQuery))).toEqual({
      view: 'all',
      status: 'ON_HOLD',
      page: '1',
      pageSize: '100',
    })
  })
})

describe('PortalPage submissions', () => {
  beforeEach(() => {
    net.posts = []
    net.cases = [held]
    net.rescanFails = null
    net.listGets = 0
    net.listFails = false
  })

  it('submits a rescan once and shows it pending on a double click', async () => {
    renderPage()
    const button = await screen.findByRole('button', { name: 'Submit rescan' })
    fireEvent.click(button)
    fireEvent.click(button)
    const pending = await screen.findByRole('button', { name: 'Submitting…' })
    expect((pending as HTMLButtonElement).disabled).toBe(true)
    net.cases = []
    net.release()
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Submitting…' })).toBeNull(),
    )
    expect(net.posts).toEqual(['/api/intake/simulate/rescan'])
  })

  it('keeps a rescan pending until the refetched list drops the row', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Submit rescan' }))
    await screen.findByRole('button', { name: 'Submitting…' })
    // The mutation succeeds, but the list still holds the row.
    net.release()
    await waitFor(() =>
      expect(net.posts).toEqual(['/api/intake/simulate/rescan']),
    )
    await waitFor(() => expect(net.listGets).toBeGreaterThanOrEqual(2))
    const still = screen.getByRole('button', { name: 'Submitting…' })
    expect((still as HTMLButtonElement).disabled).toBe(true)
  })

  it('tracks each row on its own when two are clicked quickly', async () => {
    net.cases = [held, { ...held, id: 'case-2-cccc-dddd' }]
    renderPage()
    const buttons = await screen.findAllByRole('button', { name: 'Submit rescan' })
    fireEvent.click(buttons[0])
    const first = net.release
    fireEvent.click(buttons[1])
    await waitFor(() => expect(net.posts).toHaveLength(2))
    const pending = screen.getAllByRole('button', { name: 'Submitting…' })
    expect(pending).toHaveLength(2)
    net.cases = []
    net.release()
    first()
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Submitting…' })).toBeNull(),
    )
  })

  it('shows the API reason plainly when a rescan is refused', async () => {
    net.rescanFails = 'This case is no longer waiting for a rescan.'
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Submit rescan' }))
    await waitFor(() => expect(net.posts).toHaveLength(1))
    // The refused case is no longer on hold, so the refetch drops its row.
    net.cases = []
    net.release()
    expect(
      await screen.findByText(/This case is no longer waiting for a rescan\./),
    ).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('listitem')).toBeNull())
    expect(
      screen.getByText(/This case is no longer waiting for a rescan\./),
    ).toBeTruthy()
  })

  it('re-enables the button when the list cannot be refreshed', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Submit rescan' }))
    await waitFor(() => expect(net.posts).toHaveLength(1))
    net.listFails = true
    net.release()
    const again = await screen.findByRole('button', { name: 'Submit rescan' })
    expect((again as HTMLButtonElement).disabled).toBe(false)
  })

  it('submits a scan once and shows it pending on a double click', async () => {
    renderPage()
    const button = await screen.findByRole('button', {
      name: 'Dentist finished scan',
    })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(
      (await screen.findByRole('button', { name: 'Submitting…' })) as HTMLButtonElement,
    ).toBeTruthy()
    net.release()
    await waitFor(() => expect(net.posts).toEqual(['/api/intake/simulate']))
  })
})
