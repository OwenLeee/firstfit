import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A chunk that cannot be fetched: the import of either page rejects.
vi.mock('./pages/DentistPage', () => {
  throw new Error('Failed to fetch dynamically imported module')
})
vi.mock('./pages/CaseDetailPage', () => {
  throw new Error('Failed to fetch dynamically imported module')
})

const { routes } = await import('./routes')

class SilentEventSource {
  static readonly CLOSED = 2
  readyState = 0
  addEventListener() {}
  close() {}
}

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

describe('a page that fails to load', () => {
  const reload = vi.fn()
  beforeEach(() => {
    vi.stubGlobal('EventSource', SilentEventSource)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    reload.mockReset()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('tells the dentist and offers a reload', async () => {
    renderAt('/d/some-token')
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('This page could not load')
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
  })

  it('tells the lab and offers a reload', async () => {
    renderAt('/lab/cases/abc')
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('This page could not load')
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
  })

  it('reloads the page from the button', async () => {
    const original = window.location
    vi.stubGlobal('location', { ...original, reload })
    renderAt('/d/some-token')
    fireEvent.click(await screen.findByRole('button', { name: 'Reload' }))
    expect(reload).toHaveBeenCalledOnce()
  })
})
