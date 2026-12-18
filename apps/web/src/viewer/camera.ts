export type Point3 = [number, number, number]

export interface Roi {
  center: Point3
  radius_mm: number
}

/** Margin around the ROI sphere so the whole patch sits inside the frame. */
export const FRAME_MARGIN = 1.8

/**
 * Top-down (occlusal) camera pose for a tooth. Lower arch (FDI quadrant 3 or
 * 4) is viewed from +z, upper arch (1 or 2) from -z.
 */
export function occlusalPose(
  roi: Roi,
  toothFdi: number,
  fovDeg: number,
): { position: Point3; target: Point3; up: Point3 } {
  const quadrant = Math.floor(toothFdi / 10)
  const side = quadrant === 3 || quadrant === 4 ? 1 : -1
  const d = (roi.radius_mm * FRAME_MARGIN) / Math.tan(((fovDeg / 2) * Math.PI) / 180)
  const [x, y, z] = roi.center
  return {
    position: [x, y, z + side * d],
    target: [x, y, z],
    up: [0, 1, 0],
  }
}
