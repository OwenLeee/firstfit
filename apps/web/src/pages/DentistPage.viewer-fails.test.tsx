import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DentistRequestView } from '../api'

// The 3D viewer's code cannot be fetched, as after a new release or on a dropped connection.
vi.mock('../viewer/HeatmapViewer', () => {
  throw new Error('Failed to fetch dynamically imported module')
})
vi.mock('../viewer/forget-loaded', () => {
  throw new Error('Failed to fetch dynamically imported module')
})

const view: DentistRequestView = {
  caseRef: 'abcd1234',
  toothFdi: 36,
  doctorName: 'Dr Lee',
  labName: 'Bright Lab',
  message: {
    subject: 'Margin check',
    body: 'Please choose how to continue.',
    cited_findings: [],
    options: [{ key: 'rescan', label: 'Rescan the tooth', consequence: 'New scan' }],
  },
  heatmapUrl: 'https://files/heatmap.glb',
  opposingUrl: null,
  roi: { center: [0, 0, 0], radius_mm: 8 },
  minPoint: null,
  minClearanceMm: 0.3,
  thresholdMm: 0.5,
  state: 'awaiting',
  decision: null,
  expiresAt: '2030-01-01T00:00:00.000Z',
}

globalThis.fetch = (async () =>
  new Response(JSON.stringify(view), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })) as typeof fetch

const { DentistPage } = await import('./DentistPage')

describe('DentistPage when the 3D viewer code fails to load', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('reloads the page from the view error panel', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/d/tok']}>
          <Routes>
            <Route path="/d/:token" element={<DentistPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Reload view' }))
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  })
})
