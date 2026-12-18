import { describe, expect, it } from 'vitest'
import { occlusalPose } from './camera'

const roi = { center: [-27.7, -4.32, -5.73] as [number, number, number], radius_mm: 5 }

describe('occlusalPose', () => {
  it('frames a lower tooth from +z, centred on the ROI', () => {
    const p = occlusalPose(roi, 36, 35)
    expect(p.target).toEqual(roi.center)
    expect(p.position[0]).toBe(roi.center[0])
    expect(p.position[1]).toBe(roi.center[1])
    expect(p.position[2]).toBeCloseTo(-5.73 + 28.54, 1)
    expect(p.up).toEqual([0, 1, 0])
  })

  it('frames an upper tooth from -z', () => {
    const p = occlusalPose(roi, 16, 35)
    expect(p.position[2]).toBeLessThan(p.target[2])
  })

  it('frames quadrant 4 from +z and quadrant 2 from -z', () => {
    expect(occlusalPose(roi, 46, 35).position[2]).toBeGreaterThan(roi.center[2])
    expect(occlusalPose(roi, 26, 35).position[2]).toBeLessThan(roi.center[2])
  })
})
