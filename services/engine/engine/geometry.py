"""Signed occlusal clearance between a prepared tooth and its opposing arch."""

from dataclasses import dataclass, field
from io import BytesIO

import igl
import numpy as np
import trimesh
from pydantic import BaseModel, Field

OUTSIDE_ROI_MM = 99.0
INVERTED_WARNING = "opposing normals appear inverted; sign flipped"


class Roi(BaseModel):
    center: tuple[float, float, float]
    radius_mm: float = Field(ge=1, le=15)


class EmptyRoiError(ValueError):
    """The region of interest contains no prep vertices."""


@dataclass
class ClearanceResult:
    distances: np.ndarray
    min_mm: float
    min_vertex: int
    min_point: tuple[float, float, float]
    roi_vertex_count: int
    warnings: list[str] = field(default_factory=list)


def load_mesh(data: bytes) -> trimesh.Trimesh:
    """Load an STL with coincident vertices merged."""
    return trimesh.load(BytesIO(data), file_type="stl", process=True)


def roi_mask_from_sphere(vertices: np.ndarray, roi: Roi) -> np.ndarray:
    d = np.linalg.norm(np.asarray(vertices) - np.asarray(roi.center), axis=1)
    return d <= roi.radius_mm


def compute_clearance(
    prep: trimesh.Trimesh, opposing: trimesh.Trimesh, roi_mask: np.ndarray
) -> ClearanceResult:
    roi_idx = np.flatnonzero(roi_mask)
    if roi_idx.size == 0:
        raise EmptyRoiError("ROI contains no prep vertices")

    pts = np.ascontiguousarray(prep.vertices[roi_idx], dtype=np.float64)
    opp_v = np.ascontiguousarray(opposing.vertices, dtype=np.float64)
    opp_f = np.ascontiguousarray(opposing.faces, dtype=np.int64)
    sq, face_idx, closest = igl.point_mesh_squared_distance(pts, opp_v, opp_f)

    side = np.einsum("ij,ij->i", pts - closest, opposing.face_normals[face_idx])
    signed = np.sqrt(sq) * np.where(side >= 0, 1.0, -1.0)

    warnings: list[str] = []
    if np.median(signed) < 0:  # whole ROI "inside": normals inverted, not penetration
        signed = -signed
        warnings.append(INVERTED_WARNING)

    distances = np.full(len(prep.vertices), OUTSIDE_ROI_MM, dtype=np.float32)
    distances[roi_idx] = signed
    local = int(np.argmin(signed))
    min_vertex = int(roi_idx[local])
    x, y, z = (float(c) for c in pts[local])
    return ClearanceResult(
        distances=distances,
        min_mm=float(signed[local]),
        min_vertex=min_vertex,
        min_point=(x, y, z),
        roi_vertex_count=int(roi_idx.size),
        warnings=warnings,
    )
