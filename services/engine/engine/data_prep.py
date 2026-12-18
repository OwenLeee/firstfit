"""Simulate a crown preparation on a bite-aligned real intra-oral scan pair.

The prep arch is reduced along the occlusal direction (towards the opposing
arch), so an unprepped tooth in contact becomes a "prepared" tooth with a chosen
clearance.

Weight: w = 1 for r <= roi.radius_mm (the whole ROI moves by reduction_mm), then
smoothstep down to 0 at r = radius + taper_mm. The full-reduction core is the
whole ROI rather than a smaller core such as 0.6 * radius: the whole ROI is the
prepped tooth, and a real occlusal reduction covers the whole occlusal table.
With a 0.6 * radius core, cusp contacts near the ROI edge kept their natural
clearance on a real bite-aligned scan, so the measured minimum could not be
raised.
"""

import argparse
import json
from pathlib import Path

import igl
import numpy as np
import trimesh

from engine.geometry import Roi, compute_clearance, load_mesh, roi_mask_from_sphere

DEFAULT_TAPER_MM = 2.0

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


def _weights(vertices: np.ndarray, roi: Roi, taper_mm: float) -> np.ndarray:
    """1 inside the ROI, smoothstep down to 0 at radius + taper_mm."""
    r = np.linalg.norm(vertices - np.asarray(roi.center), axis=1)
    t = np.clip((r - roi.radius_mm) / taper_mm, 0.0, 1.0)
    return 1.0 - t * t * (3.0 - 2.0 * t)


def simulate_prep(
    prep: trimesh.Trimesh,
    opposing: trimesh.Trimesh,
    roi: Roi,
    reduction_mm: float,
    *,
    taper_mm: float = DEFAULT_TAPER_MM,
) -> trimesh.Trimesh:
    """Return a copy of ``prep`` reduced by ``reduction_mm`` inside the ROI."""
    if taper_mm <= 0:
        raise ValueError("taper_mm must be positive")
    mask = roi_mask_from_sphere(prep.vertices, roi)
    direction = occlusal_direction(prep, opposing, mask)
    out = prep.copy()
    v = np.array(prep.vertices, dtype=np.float64)
    w = _weights(v, roi, taper_mm)
    out.vertices = v - reduction_mm * w[:, None] * direction
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description="Simulate a crown prep on a real scan pair")
    parser.add_argument("--prep-arch", type=Path, required=True)
    parser.add_argument("--opposing", type=Path, required=True)
    parser.add_argument("--center", type=float, nargs=3, required=True, metavar=("X", "Y", "Z"))
    parser.add_argument("--radius", type=float, required=True)
    parser.add_argument("--reduction", type=float, required=True)
    parser.add_argument("--taper", type=float, default=DEFAULT_TAPER_MM)
    parser.add_argument("--fdi", type=int, required=True)
    parser.add_argument("--patient", default="196")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    prep = load_mesh(args.prep_arch.read_bytes())
    opposing = load_mesh(args.opposing.read_bytes())
    roi = Roi(center=tuple(args.center), radius_mm=args.radius)

    before = compute_clearance(prep, opposing, roi_mask_from_sphere(prep.vertices, roi))
    prepped = simulate_prep(prep, opposing, roi, args.reduction, taper_mm=args.taper)
    after = compute_clearance(prepped, opposing, roi_mask_from_sphere(prepped.vertices, roi))
    direction = occlusal_direction(prep, opposing, roi_mask_from_sphere(prep.vertices, roi))

    args.out.mkdir(parents=True, exist_ok=True)
    prepped.export(args.out / "prep.stl")
    opposing.export(args.out / "opposing.stl")
    meta = {
        "roi": roi.model_dump(),
        "toothFdi": args.fdi,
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
                "occlusalDirection": [round(float(c), 4) for c in direction],
                "minBeforeMm": round(before.min_mm, 4),
                "warningsBefore": before.warnings,
                "minAfterMm": round(after.min_mm, 4),
                "warningsAfter": after.warnings,
            }
        )
    )


if __name__ == "__main__":
    main()
