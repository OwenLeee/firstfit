"""Signed occlusal clearance between a prepared tooth and its opposing arch."""

from dataclasses import dataclass, field
from io import BytesIO

import igl
import numpy as np
import trimesh
from pydantic import BaseModel, Field

OUTSIDE_ROI_MM = 99.0
INVERTED_WARNING = "opposing normals appear inverted; sign flipped"
# How close, in mm, a closest point must be to an open edge to count as on it.
_ON_EDGE_MM = 1e-6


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


def _boundary_edges_of_faces(mesh: trimesh.Trimesh) -> np.ndarray:
    """(faces, 3) bool: edge k of face f is used by no other face, i.e. it lies
    on the open border of the scan. Edge k runs from corner k to corner k+1."""
    on_border = np.zeros(len(mesh.edges_sorted), dtype=bool)
    on_border[trimesh.grouping.group_rows(mesh.edges_sorted, require_count=1)] = True
    # trimesh lists face f's edges at rows 3f, 3f+1, 3f+2 in corner order.
    return on_border.reshape(-1, 3)


def _on_open_border(
    mesh: trimesh.Trimesh, face_idx: np.ndarray, closest: np.ndarray
) -> np.ndarray:
    """Whether each closest point lies on an open border edge of the mesh,
    including on a vertex of that border."""
    border_edges = _boundary_edges_of_faces(mesh)
    border = border_edges[face_idx]
    out = np.zeros(len(face_idx), dtype=bool)
    tri = mesh.vertices[mesh.faces[face_idx]]
    # At a border vertex the returned face may be any face around it, one
    # whose own edges are all interior, so the corners are checked as well.
    on_border_vertex = np.zeros(len(mesh.vertices), dtype=bool)
    on_border_vertex[mesh.edges[border_edges.reshape(-1)]] = True
    corner_on_border = on_border_vertex[mesh.faces[face_idx]]
    for k in range(3):
        rows = np.flatnonzero(corner_on_border[:, k])
        gap = np.linalg.norm(tri[rows, k] - closest[rows], axis=1)
        out[rows] |= gap <= _ON_EDGE_MM
    for k in range(3):
        rows = np.flatnonzero(border[:, k])
        if rows.size == 0:
            continue
        a, b, p = tri[rows, k], tri[rows, (k + 1) % 3], closest[rows]
        ab = b - a
        t = np.clip(np.einsum("ij,ij->i", p - a, ab) / np.einsum("ij,ij->i", ab, ab), 0.0, 1.0)
        gap = np.linalg.norm(a + t[:, None] * ab - p, axis=1)
        out[rows] |= gap <= _ON_EDGE_MM
    return out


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

    # A vertex whose closest point is on the open border of the opposing scan
    # has no opposing surface above it, and the border face's normal gives no
    # meaningful sign; it is left out like a vertex outside the region.
    warnings: list[str] = []
    beyond = _on_open_border(opposing, face_idx, closest)
    if beyond.all():
        raise EmptyRoiError("no prep vertex in the region has opposing surface above it")
    if beyond.any():
        n = int(beyond.sum())
        warnings.append(
            "1 region vertex has no opposing surface above it; left out"
            if n == 1
            else f"{n} region vertices have no opposing surface above them; left out"
        )
        keep = ~beyond
        roi_idx, pts, sq, face_idx, closest = (
            roi_idx[keep], pts[keep], sq[keep], face_idx[keep], closest[keep]
        )

    side = np.einsum("ij,ij->i", pts - closest, opposing.face_normals[face_idx])
    signed = np.sqrt(sq) * np.where(side >= 0, 1.0, -1.0)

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
