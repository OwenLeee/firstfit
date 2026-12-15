import { BufferAttribute, BufferGeometry } from 'three'
import { describe, expect, it } from 'vitest'
import { applyHeatmapColors, clearanceToColor } from './heatmap-colors'

const NEUTRAL = [0.85, 0.85, 0.82]
const RED = [0.86, 0.15, 0.15]
const AMBER = [0.95, 0.75, 0.1]
const GREEN = [0.2, 0.65, 0.35]

describe('clearanceToColor', () => {
  it('is neutral outside the ROI (sentinel 99)', () => {
    expect(clearanceToColor(99, 1)).toEqual(NEUTRAL)
  })

  it('is red below the threshold', () => {
    expect(clearanceToColor(0.6, 1)).toEqual(RED)
  })

  it('is amber within 0.5 mm above the threshold', () => {
    expect(clearanceToColor(1.2, 1)).toEqual(AMBER)
  })

  it('is green from 0.5 mm above the threshold', () => {
    expect(clearanceToColor(1.6, 1)).toEqual(GREEN)
  })

  it('is amber at the threshold itself (the threshold is not red)', () => {
    expect(clearanceToColor(1.0, 1)).toEqual(AMBER)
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
      new BufferAttribute(new Float32Array([0.5, 1.2, 99]), 1),
    )

    applyHeatmapColors(geometry, 1)

    const color = geometry.getAttribute('color')
    expect(color.itemSize).toBe(3)
    expect(color.array).toHaveLength(9)
    const got = Array.from(color.array)
    const want = [...RED, ...AMBER, ...NEUTRAL]
    got.forEach((v, i) => expect(v).toBeCloseTo(want[i], 6))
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
    Array.from(color.array).forEach((v, i) =>
      expect(v).toBeCloseTo(AMBER[i], 6),
    )
  })
})
