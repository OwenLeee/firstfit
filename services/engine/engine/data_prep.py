"""Simulate a crown preparation on a bite-aligned real intra-oral scan pair.

The prep arch is reduced along the occlusal direction (towards the opposing
arch), so an unprepped tooth in contact becomes a "prepared" tooth with a chosen
clearance.

The reduction stays inside an outline of the prepared tooth, a convex polygon in
the scan's xy plane drawn along the gaps to the teeth beside it. Vertices outside
the outline never move, so the neighbouring teeth are not cut.

Weight: w = 1 for r <= roi.radius_mm, then smoothstep down to 0 at
r = radius + taper_mm, times a smoothstep from 0 on the outline to 1 at
EDGE_BLEND_MM inside it. The full-reduction core is the whole ROI rather than a
smaller core such as 0.6 * radius, because a real occlusal reduction covers the
whole occlusal table.

The command measures the result with the engine and writes nothing when the
minimum, or any other vertex of the ROI, is not on the prepared tooth.
"""

import argparse
import json
from collections.abc import Sequence
from pathlib import Path

import igl
import numpy as np
import trimesh

from engine.geometry import (
    ClearanceResult,
    Roi,
    compute_clearance,
    load_mesh,
    roi_mask_from_sphere,
)

DEFAULT_TAPER_MM = 2.0
# About one mesh edge: the wall next to a neighbouring tooth is this wide.
EDGE_BLEND_MM = 0.3
# A face counts as chewing surface when it faces within this angle of the
# occlusal direction.
OCCLUSAL_ANGLE_DEG = 45.0

# Corners (x, y) of a convex polygon around the prepared tooth.
Outline = Sequence[tuple[float, float]]

LICENCE = "CC BY-NC-SA 4.0"
LICENCE_URL = "https://ditto.ing.unimore.it/bits2bites/license/"
ATTRIBUTION = (
    "Bits2Bites dataset (UNIMORE): Borghi, L., Lumetti, L., Cremonini, F., Rizzo, F., "
    "Grana, C., Lombardo, L., & Bolelli, F. (2025). Bits2Bites: Intra-oral Scans "
    "Occlusal Classification. Oral and Dental Image Analysis Workshop - MICCAI 2025. "
    "Modified: simulated crown preparation."
)


def occlusal_direction(
    prep: trimesh.Trimesh, opposing: trimesh.Trimesh, roi_mask: np.ndarray
) -> np.ndarray:
    """Unit vector from the prep ROI towards the opposing arch.

    The mean of (closest point on opposing - p) over ROI prep vertices.
    """
    pts = np.ascontiguousarray(prep.vertices[roi_mask], dtype=np.float64)
    if len(pts) == 0:
        raise ValueError("ROI contains no prep vertices")
    _, _, closest = igl.point_mesh_squared_distance(
        pts,
        np.ascontiguousarray(opposing.vertices, dtype=np.float64),
        np.ascontiguousarray(opposing.faces, dtype=np.int64),
    )
    mean = (closest - pts).mean(axis=0)
    norm = np.linalg.norm(mean)
    if norm == 0:
        raise ValueError("occlusal direction is undefined")
    return mean / norm


def inside_outline_mm(points: np.ndarray, outline: Outline) -> np.ndarray:
    """How far each point is inside the outline, seen along z; negative outside."""
    corners = np.asarray(outline, dtype=np.float64)
    if corners.ndim != 2 or corners.shape[1] != 2 or len(corners) < 3:
        raise ValueError("outline needs at least three (x, y) corners")
    edges = np.roll(corners, -1, axis=0) - corners
    following = np.roll(edges, -1, axis=0)
    turns = edges[:, 0] * following[:, 1] - edges[:, 1] * following[:, 0]
    if not (np.all(turns > 0) or np.all(turns < 0)):
        raise ValueError("outline must be convex")
    inward = np.column_stack([-edges[:, 1], edges[:, 0]]) * np.sign(turns[0])
    inward /= np.linalg.norm(inward, axis=1)[:, None]
    xy = np.asarray(points, dtype=np.float64)[:, None, :2]
    return np.einsum("pej,ej->pe", xy - corners[None], inward).min(axis=1)


def _smoothstep(t: np.ndarray) -> np.ndarray:
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _weights(vertices: np.ndarray, roi: Roi, outline: Outline, taper_mm: float) -> np.ndarray:
    """1 inside the ROI, down to 0 at radius + taper_mm and on the outline."""
    r = np.linalg.norm(vertices - np.asarray(roi.center), axis=1)
    radial = 1.0 - _smoothstep((r - roi.radius_mm) / taper_mm)
    return radial * _smoothstep(inside_outline_mm(vertices, outline) / EDGE_BLEND_MM)


def simulate_prep(
    prep: trimesh.Trimesh,
    opposing: trimesh.Trimesh,
    roi: Roi,
    outline: Outline,
    reduction_mm: float,
    *,
    taper_mm: float = DEFAULT_TAPER_MM,
) -> trimesh.Trimesh:
    """Return a copy of ``prep`` with the outlined tooth reduced by ``reduction_mm``."""
    if taper_mm <= 0:
        raise ValueError("taper_mm must be positive")
    mask = roi_mask_from_sphere(prep.vertices, roi)
    direction = occlusal_direction(prep, opposing, mask)
    out = prep.copy()
    v = np.array(prep.vertices, dtype=np.float64)
    w = _weights(v, roi, outline, taper_mm)
    out.vertices = v - reduction_mm * w[:, None] * direction
    return out


def require_region_on_tooth(
    prep: trimesh.Trimesh, region: np.ndarray, result: ClearanceResult, outline: Outline
) -> None:
    """Raise unless the minimum and every vertex of the region are on the outlined tooth."""
    inside = inside_outline_mm(prep.vertices, outline)
    at_min = float(inside[result.min_vertex])
    if at_min <= 0:
        x, y, z = result.min_point
        raise ValueError(
            f"the minimum ({result.min_mm:.3f} mm at {x:.2f}, {y:.2f}, {z:.2f}) is not on the "
            f"prepared tooth: it is {-at_min:.2f} mm outside the outline"
        )
    off = int(np.count_nonzero(region & (inside <= 0)))
    if off:
        raise ValueError(
            f"{off} of the region's {int(np.count_nonzero(region))} vertices are not on the "
            "prepared tooth: move the region or make it smaller"
        )


def occlusal_coverage(
    prep: trimesh.Trimesh, roi: Roi, outline: Outline, direction: np.ndarray
) -> float:
    """Share of the tooth's chewing surface, by area, that is inside the ROI."""
    centres = prep.triangles_center
    chewing = (inside_outline_mm(centres, outline) > 0) & (
        prep.face_normals @ direction > np.cos(np.radians(OCCLUSAL_ANGLE_DEG))
    )
    area = prep.area_faces
    return float(area[chewing & roi_mask_from_sphere(centres, roi)].sum() / area[chewing].sum())


def main() -> None:
    parser = argparse.ArgumentParser(description="Simulate a crown prep on a real scan pair")
    parser.add_argument("--prep-arch", type=Path, required=True)
    parser.add_argument("--opposing", type=Path, required=True)
    parser.add_argument("--center", type=float, nargs=3, required=True, metavar=("X", "Y", "Z"))
    parser.add_argument("--radius", type=float, required=True)
    parser.add_argument(
        "--outline",
        type=float,
        nargs="+",
        required=True,
        metavar="X Y",
        help="corners of a convex polygon around the prepared tooth, along the gaps beside it",
    )
    parser.add_argument("--reduction", type=float, required=True)
    parser.add_argument("--taper", type=float, default=DEFAULT_TAPER_MM)
    parser.add_argument("--fdi", type=int, required=True)
    parser.add_argument("--patient", default="196")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if len(args.outline) % 2:
        parser.error("--outline needs an even number of values: X Y for each corner")
    outline = list(zip(args.outline[::2], args.outline[1::2]))

    prep = load_mesh(args.prep_arch.read_bytes())
    opposing = load_mesh(args.opposing.read_bytes())
    roi = Roi(center=tuple(args.center), radius_mm=args.radius)

    before = compute_clearance(prep, opposing, roi_mask_from_sphere(prep.vertices, roi))
    prepped = simulate_prep(prep, opposing, roi, outline, args.reduction, taper_mm=args.taper)
    region = roi_mask_from_sphere(prepped.vertices, roi)
    after = compute_clearance(prepped, opposing, region)
    require_region_on_tooth(prepped, region, after, outline)
    direction = occlusal_direction(prep, opposing, roi_mask_from_sphere(prep.vertices, roi))
    from_centre = float(np.linalg.norm(np.subtract(after.min_point, roi.center)))

    args.out.mkdir(parents=True, exist_ok=True)
    prepped.export(args.out / "prep.stl")
    opposing.export(args.out / "opposing.stl")
    meta = {
        "roi": roi.model_dump(),
        "toothFdi": args.fdi,
        "toothOutline": outline,
        "source": "bits2bites",
        "patient": args.patient,
        "licence": LICENCE,
        "licenceUrl": LICENCE_URL,
        "attribution": ATTRIBUTION,
        "reductionMm": args.reduction,
        "taperMm": args.taper,
        "measuredMinMm": round(after.min_mm, 4),
    }
    (args.out / "case.json").write_text(json.dumps(meta, indent=2))
    print(
        json.dumps(
            {
                "roiVertexCount": after.roi_vertex_count,
                "occlusalCoverage": round(occlusal_coverage(prep, roi, outline, direction), 3),
                "occlusalDirection": [round(float(c), 4) for c in direction],
                "minBeforeMm": round(before.min_mm, 4),
                "warningsBefore": before.warnings,
                "minAfterMm": round(after.min_mm, 4),
                "minPoint": [round(c, 2) for c in after.min_point],
                "minFromCentreMm": round(from_centre, 2),
                "warningsAfter": after.warnings,
            }
        )
    )


if __name__ == "__main__":
    main()
