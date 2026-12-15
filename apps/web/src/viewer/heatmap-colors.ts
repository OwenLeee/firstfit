import { BufferAttribute, type BufferGeometry } from 'three'

export type Rgb = [number, number, number]

/** Vertices outside the ROI carry this sentinel in `_clearance` (see the engine). */
export const OUTSIDE_ROI_MM = 99

/** Width of the amber band above the threshold, in millimetres. */
export const AMBER_BAND_MM = 0.5

export const HEATMAP_COLORS = {
  neutral: [0.85, 0.85, 0.82],
  red: [0.86, 0.15, 0.15],
  amber: [0.95, 0.75, 0.1],
  green: [0.2, 0.65, 0.35],
} as const satisfies Record<string, Rgb>

/** Discrete colour band for a clearance distance `d` (mm), so pass and fail read at a glance. */
export function clearanceToColor(d: number, thresholdMm: number): Rgb {
  const c =
    d >= OUTSIDE_ROI_MM
      ? HEATMAP_COLORS.neutral
      : d < thresholdMm
        ? HEATMAP_COLORS.red
        : d < thresholdMm + AMBER_BAND_MM
          ? HEATMAP_COLORS.amber
          : HEATMAP_COLORS.green
  return [c[0], c[1], c[2]]
}

/**
 * Writes the per-vertex `color` attribute from `_clearance`. Re-running it
 * with a new threshold updates the same attribute in place.
 */
export function applyHeatmapColors(
  geometry: BufferGeometry,
  thresholdMm: number,
): void {
  const clearance = geometry.getAttribute('_clearance')
  if (!clearance) throw new Error('geometry has no _clearance attribute')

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
