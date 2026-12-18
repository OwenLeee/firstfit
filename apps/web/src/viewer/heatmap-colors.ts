import { BufferAttribute, type BufferGeometry } from 'three'

export type Rgb = [number, number, number]

/** Vertices outside the ROI carry this sentinel in `_clearance` (see the engine). */
export const OUTSIDE_ROI_MM = 99

/** Width of the sand band just above the required minimum, in millimetres. */
export const MARGIN_BAND_MM = 0.15

/** How far below the minimum the colour takes to reach its darkest, in mm. */
export const BELOW_SPAN_MM = 0.45

/** How far above the margin band the colour takes to reach its deepest, in mm. */
export const CLEAR_SPAN_MM = 1.0

/**
 * The clearance scale as sRGB hex, the same values as the --ff-heat-* custom
 * properties in index.css. Vermilion below the minimum, sand just above it,
 * blue-teal when clear: a diverging scale that stays apart for red-green
 * colour-blind readers. Below the minimum is also hatched in the viewer, so
 * it never depends on colour alone.
 */
export const HEATMAP_HEX = {
  thin: 0x9a3a1c,
  below: 0xe39270,
  margin: 0xf3e6c6,
  clear: 0xe4eef0,
  thick: 0x9dbdc7,
  outside: 0xc9c9c4,
} as const

/** One sRGB channel (0 to 255) as linear light, which vertex colours expect. */
export function srgbToLinear(channel: number): number {
  const c = channel / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/** A hex colour as linear RGB. */
export function hexToLinear(hex: number): Rgb {
  return [
    srgbToLinear((hex >> 16) & 0xff),
    srgbToLinear((hex >> 8) & 0xff),
    srgbToLinear(hex & 0xff),
  ]
}

export const HEATMAP_COLORS = {
  thin: hexToLinear(HEATMAP_HEX.thin),
  below: hexToLinear(HEATMAP_HEX.below),
  margin: hexToLinear(HEATMAP_HEX.margin),
  clear: hexToLinear(HEATMAP_HEX.clear),
  thick: hexToLinear(HEATMAP_HEX.thick),
  outside: hexToLinear(HEATMAP_HEX.outside),
} as const satisfies Record<string, Rgb>

const clamp01 = (t: number) => Math.min(1, Math.max(0, t))

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

/**
 * Linear RGB for a clearance distance `d` (mm) against the required minimum.
 * Below it: from the light to the dark vermilion as it gets thinner. At the
 * minimum and up to 0.15 mm above: sand. Clear: pale to deeper blue-teal.
 */
export function clearanceToColor(d: number, thresholdMm: number): Rgb {
  if (d >= OUTSIDE_ROI_MM) return [...HEATMAP_COLORS.outside]
  const above = d - thresholdMm
  if (above < 0) {
    return mix(HEATMAP_COLORS.below, HEATMAP_COLORS.thin, clamp01(-above / BELOW_SPAN_MM))
  }
  if (above < MARGIN_BAND_MM) return [...HEATMAP_COLORS.margin]
  return mix(
    HEATMAP_COLORS.clear,
    HEATMAP_COLORS.thick,
    clamp01((above - MARGIN_BAND_MM) / CLEAR_SPAN_MM),
  )
}

/** Name of the copy of `_clearance` the viewer's shader reads. */
export const CLEARANCE_ATTRIBUTE = 'ffClearance'

/**
 * Writes the per-vertex `color` attribute from `_clearance`. Re-running it
 * with a new threshold updates the same attribute in place. Also exposes the
 * clearance to the shader under a GLSL-safe name, for the hatch and contour.
 */
export function applyHeatmapColors(
  geometry: BufferGeometry,
  thresholdMm: number,
): void {
  const clearance = geometry.getAttribute('_clearance')
  if (!clearance) throw new Error('geometry has no _clearance attribute')
  if (geometry.getAttribute(CLEARANCE_ATTRIBUTE) !== clearance) {
    geometry.setAttribute(CLEARANCE_ATTRIBUTE, clearance)
  }

  let color = geometry.getAttribute('color')
  if (!color || color.count !== clearance.count || color.itemSize !== 3) {
    color = new BufferAttribute(new Float32Array(clearance.count * 3), 3)
    geometry.setAttribute('color', color)
  }
  for (let i = 0; i < clearance.count; i++) {
    const [r, g, b] = clearanceToColor(clearance.getX(i), thresholdMm)
    color.setXYZ(i, r, g, b)
  }
  color.needsUpdate = true
}
