import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const net = vi.hoisted(() => ({
  posts: [] as string[],
  release: (() => {}) as () => void,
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
  id: 'case-1',
  status: 'ON_HOLD',
  toothFdi: 36,
  doctorName: 'Dr Lee',
}

globalThis.fetch = (async (input: Request) => {
  const url = new URL(input.url)
  if (input.method === 'POST') {
    net.posts.push(url.pathname)
    await new Promise<void>((resolve) => (net.release = resolve))
    return new Response(null, { status: 201 })
  }
  if (url.pathname.endsWith('/intake/scenarios')) return json(scenarios)
  return json([held])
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

describe('PortalPage submissions', () => {
  beforeEach(() => {
    net.posts = []
  })

  it('submits a rescan once and shows it pending on a double click', async () => {
    renderPage()
    const button = await screen.findByRole('button', { name: 'Submit rescan' })
    fireEvent.click(button)
    fireEvent.click(button)
    const pending = await screen.findByRole('button', { name: 'Submitting…' })
    expect((pending as HTMLButtonElement).disabled).toBe(true)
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
