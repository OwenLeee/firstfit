import { BufferAttribute, BufferGeometry } from 'three'
import { describe, expect, it } from 'vitest'
import {
  applyHeatmapColors,
  CLEARANCE_ATTRIBUTE,
  clearanceToColor,
  hexToLinear,
  srgbToLinear,
} from './heatmap-colors'

// The scale's stops, as sRGB hex (the --ff-heat-* tokens).
const OUTSIDE = hexToLinear(0xc9c9c4)
const THIN = hexToLinear(0x9a3a1c)
const BELOW = hexToLinear(0xe39270)
const MARGIN = hexToLinear(0xf3e6c6)
const CLEAR = hexToLinear(0xe4eef0)
const THICK = hexToLinear(0x9dbdc7)

const close = (got: number[], want: number[]) =>
  got.forEach((v, i) => expect(v).toBeCloseTo(want[i], 6))

describe('srgbToLinear', () => {
  it('maps black, white and mid grey to linear light', () => {
    expect(srgbToLinear(0)).toBe(0)
    expect(srgbToLinear(255)).toBeCloseTo(1, 6)
    expect(srgbToLinear(128)).toBeCloseTo(0.2158605, 6)
  })
})

describe('clearanceToColor', () => {
  it('is neutral outside the ROI (sentinel 99)', () => {
    close(clearanceToColor(99, 1), OUTSIDE)
  })

  it('is light vermilion just below the threshold', () => {
    close(clearanceToColor(1 - 1e-9, 1), BELOW)
  })

  it('darkens to the thinnest vermilion 0.45 mm or more below the threshold', () => {
    close(clearanceToColor(0.55, 1), THIN)
    close(clearanceToColor(0.2, 1), THIN)
  })

  it('is sand at the threshold itself (the threshold is not below)', () => {
    close(clearanceToColor(1.0, 1), MARGIN)
    close(clearanceToColor(1.1, 1), MARGIN)
  })

  it('is pale blue-teal once 0.15 mm clear, deeper with more clearance', () => {
    close(clearanceToColor(0.65, 0.5), CLEAR)
    close(clearanceToColor(2.15, 1), THICK)
    close(clearanceToColor(3, 1), THICK)
  })

  it('keeps every value below the threshold warmer than every value above', () => {
    // Red channel minus blue channel: positive for the vermilion side only.
    const warmth = (d: number) => {
      const [r, , b] = clearanceToColor(d, 1)
      return r - b
    }
    for (const d of [0.1, 0.5, 0.9, 0.99]) expect(warmth(d)).toBeGreaterThan(0.25)
    for (const d of [1.2, 1.6, 2.5]) expect(warmth(d)).toBeLessThan(0)
  })
})

describe('applyHeatmapColors', () => {
  it('writes a per-vertex color attribute from _clearance', () => {
    const geometry = new BufferGeometry()
    geometry.setAttribute(
      'position',
      new BufferAttribute(new Float32Array(9), 3),
    )
    geometry.setAttribute(
      '_clearance',
      new BufferAttribute(new Float32Array([0.5, 1.05, 99]), 1),
    )

    applyHeatmapColors(geometry, 1)

    const color = geometry.getAttribute('color')
    expect(color.itemSize).toBe(3)
    expect(color.array).toHaveLength(9)
    close(Array.from(color.array), [...THIN, ...MARGIN, ...OUTSIDE])
  })

  it('exposes the clearance to the shader under a GLSL-safe name', () => {
    const geometry = new BufferGeometry()
    const clearance = new BufferAttribute(new Float32Array([0.6]), 1)
    geometry.setAttribute('_clearance', clearance)
    applyHeatmapColors(geometry, 1)
    expect(geometry.getAttribute(CLEARANCE_ATTRIBUTE)).toBe(clearance)
  })

  it('recolours in place when the threshold changes', () => {
    const geometry = new BufferGeometry()
    geometry.setAttribute(
      '_clearance',
      new BufferAttribute(new Float32Array([0.6]), 1),
    )
    applyHeatmapColors(geometry, 1)
    const color = geometry.getAttribute('color') as BufferAttribute
    const version = color.version

    applyHeatmapColors(geometry, 0.5)

    expect(geometry.getAttribute('color')).toBe(color)
    expect(color.version).toBeGreaterThan(version)
    close(Array.from(color.array), MARGIN)
  })
})
