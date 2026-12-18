import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { Group, PerspectiveCamera } from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const loader = vi.hoisted(() => ({ fail: false }))

// The 3D canvas is replaced by a plain container; the scene components run for real.
vi.mock('@react-three/fiber', () => ({
  Canvas: ({ children }: { children: ReactNode }) => (
    <div data-testid="canvas">{children}</div>
  ),
  useLoader: () => {
    if (loader.fail) throw new Error('STL 403')
    return {}
  },
  useThree: (select: (state: { camera: PerspectiveCamera }) => unknown) =>
    select({ camera: new PerspectiveCamera() }),
}))
vi.mock('@react-three/drei', () => ({
  Html: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  OrbitControls: () => null,
  useGLTF: () => ({ scene: new Group() }),
}))
vi.mock('three/examples/jsm/loaders/STLLoader.js', () => ({ STLLoader: class {} }))

const { HeatmapViewer } = await import('./HeatmapViewer')

const props = {
  heatmapUrl: 'https://files/heatmap.glb',
  opposingUrl: 'https://files/opposing.stl',
  thresholdMm: 0.5,
  minPoint: [1, 2, 3] as [number, number, number],
  roi: { center: [0, 0, 0] as [number, number, number], radius_mm: 8 },
  toothFdi: 36,
  minClearanceMm: 0.31,
}

describe('HeatmapViewer opposing arch', () => {
  beforeEach(() => {
    loader.fail = false
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('shows no notice while the opposing arch loads', () => {
    render(<HeatmapViewer {...props} showOpposing />)
    expect(screen.queryByText('The opposing arch could not load.')).toBeNull()
    expect(screen.getByText('0.31 mm')).toBeTruthy()
  })

  it('keeps the prep view and pin and shows a notice when the opposing arch fails', () => {
    loader.fail = true
    render(<HeatmapViewer {...props} showOpposing />)
    expect(screen.getByText('The opposing arch could not load.')).toBeTruthy()
    expect(screen.getByTestId('canvas')).toBeTruthy()
    expect(screen.getByText('0.31 mm')).toBeTruthy()
    expect(screen.queryByText('The 3D view could not load.')).toBeNull()
  })

  it('does not try the opposing arch while it is hidden', () => {
    loader.fail = true
    render(<HeatmapViewer {...props} showOpposing={false} />)
    expect(screen.queryByText('The opposing arch could not load.')).toBeNull()
  })
})
