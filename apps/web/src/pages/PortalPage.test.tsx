import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const net = vi.hoisted(() => ({
  posts: [] as string[],
  release: (() => {}) as () => void,
  cases: [] as Record<string, unknown>[],
  rescanFails: null as string | null,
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
  return json(net.cases)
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
      new Date(held.createdAt).toLocaleString(),
    )
    expect(rows[1].textContent).toContain('case-2-c')
    expect(rows[1].textContent).toContain(
      new Date('2026-03-05T16:45:00.000Z').toLocaleString(),
    )
    expect(rows[0].textContent).not.toBe(rows[1].textContent)
  })
})

describe('PortalPage submissions', () => {
  beforeEach(() => {
    net.posts = []
    net.cases = [held]
    net.rescanFails = null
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
