import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import type { DentistRequestView } from '../api'

// The 3D viewer's code arrives only when the test lets it, as on a slow phone.
const chunk = vi.hoisted(() => {
  let release = () => {}
  const loaded = new Promise<void>((resolve) => (release = resolve))
  return { loaded, release: () => release() }
})
vi.mock('../viewer/HeatmapViewer', async () => {
  await chunk.loaded
  return { HeatmapViewer: () => <div data-testid="viewer" /> }
})
vi.mock('@react-three/fiber', () => ({ useLoader: { clear() {} } }))
vi.mock('@react-three/drei', () => ({ useGLTF: { clear() {} } }))
vi.mock('three/examples/jsm/loaders/STLLoader.js', () => ({ STLLoader: class {} }))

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

describe('DentistPage before the 3D viewer has loaded', () => {
  it('shows the measurement, message and options, then the viewer', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/d/tok']}>
          <Routes>
            <Route path="/d/:token" element={<DentistPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('Margin check')).toBeTruthy()
    expect(screen.getByText('Please choose how to continue.')).toBeTruthy()
    expect(screen.getByText(/0\.30/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Rescan the tooth/ })).toBeTruthy()
    expect(screen.getByText('Loading 3D view…')).toBeTruthy()
    expect(screen.queryByTestId('viewer')).toBeNull()
    await act(async () => chunk.release())
    expect(await screen.findByTestId('viewer')).toBeTruthy()
  })
})
