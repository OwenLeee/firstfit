import { act, fireEvent, render, screen } from '@testing-library/react'
import { type ReactNode, StrictMode } from 'react'
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  PerspectiveCamera,
} from 'three'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const loader = vi.hoisted(() => ({
  fail: false,
  heatmap: 'ready' as 'ready' | 'pending',
  finish: () => {},
  scene: null as unknown,
  stl: null as unknown,
  clearGltf: vi.fn(),
  clearStl: vi.fn(),
}))

// The 3D canvas is replaced by a plain container; the scene components run for real.
vi.mock('@react-three/fiber', () => ({
  Canvas: ({ children }: { children: ReactNode }) => (
    <div data-testid="canvas">{children}</div>
  ),
  useLoader: Object.assign(
    () => {
      if (loader.fail) throw new Error('STL 403')
      return loader.stl ?? new BufferGeometry()
    },
    { clear: loader.clearStl },
  ),
  useThree: (select: (state: { camera: PerspectiveCamera }) => unknown) =>
    select({ camera: new PerspectiveCamera() }),
}))
vi.mock('@react-three/drei', () => ({
  Html: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  OrbitControls: () => null,
  useGLTF: Object.assign(
    () => {
      if (loader.heatmap === 'pending') {
        throw new Promise<void>((resolve) => {
          loader.finish = () => {
            loader.heatmap = 'ready'
            resolve()
          }
        })
      }
      return { scene: loader.scene ?? new Group() }
    },
    { clear: loader.clearGltf },
  ),
}))
vi.mock('three/examples/jsm/loaders/STLLoader.js', () => ({
  STLLoader: class STLLoader {},
}))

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
    loader.heatmap = 'ready'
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

  it('offers to try the opposing arch again when it fails', () => {
    loader.fail = true
    const onRetryOpposing = vi.fn()
    render(<HeatmapViewer {...props} showOpposing onRetryOpposing={onRetryOpposing} />)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetryOpposing).toHaveBeenCalledOnce()
  })

  it('labels the pin with the measured text it is given', () => {
    render(<HeatmapViewer {...props} showOpposing={false} minClearanceText="0.306" />)
    expect(screen.getByText('0.306 mm')).toBeTruthy()
    expect(screen.queryByText('0.31 mm')).toBeNull()
  })

  it('does not try the opposing arch while it is hidden', () => {
    loader.fail = true
    render(<HeatmapViewer {...props} showOpposing={false} />)
    expect(screen.queryByText('The opposing arch could not load.')).toBeNull()
  })
})

describe('HeatmapViewer loading state', () => {
  beforeEach(() => {
    loader.fail = false
    loader.heatmap = 'ready'
  })

  it('says the 3D view is loading until the prep mesh arrives', async () => {
    loader.heatmap = 'pending'
    render(<HeatmapViewer {...props} showOpposing={false} />)
    expect(screen.getByText('Loading 3D view…')).toBeTruthy()
    expect(screen.queryByText('0.31 mm')).toBeNull()
    await act(async () => loader.finish())
    expect(screen.queryByText('Loading 3D view…')).toBeNull()
    expect(screen.getByText('0.31 mm')).toBeTruthy()
  })

  it('shows no loading text once the mesh is there', () => {
    render(<HeatmapViewer {...props} showOpposing={false} />)
    expect(screen.queryByText('Loading 3D view…')).toBeNull()
  })
})

/** A scan with one measured mesh, as the engine writes it. */
function measuredScan() {
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(9), 3))
  geometry.setAttribute('_clearance', new BufferAttribute(new Float32Array([1, 1, 1]), 1))
  const scene = new Group()
  scene.add(new Mesh(geometry))
  return { scene, geometry }
}

describe('HeatmapViewer when it closes', () => {
  beforeEach(() => {
    loader.fail = false
    loader.heatmap = 'ready'
    loader.scene = null
    loader.stl = new BufferGeometry()
    loader.clearGltf.mockReset()
    loader.clearStl.mockReset()
  })

  it('releases the meshes it loaded and forgets their URLs', async () => {
    const { scene, geometry } = measuredScan()
    loader.scene = scene
    const disposeScan = vi.spyOn(geometry, 'dispose')
    const disposeOpposing = vi.spyOn(loader.stl as BufferGeometry, 'dispose')
    const view = render(<HeatmapViewer {...props} showOpposing />)
    view.unmount()
    expect(disposeScan).toHaveBeenCalled()
    expect(disposeOpposing).toHaveBeenCalled()
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(loader.clearGltf).toHaveBeenCalledWith(props.heatmapUrl)
    expect(loader.clearStl).toHaveBeenCalledWith(
      expect.anything(),
      props.opposingUrl,
    )
  })

  it('keeps the loaded meshes while it stays open', async () => {
    render(
      <StrictMode>
        <HeatmapViewer {...props} showOpposing />
      </StrictMode>,
    )
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(loader.clearGltf).not.toHaveBeenCalled()
    expect(loader.clearStl).not.toHaveBeenCalled()
  })
})
