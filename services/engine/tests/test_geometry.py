import os
import time

import numpy as np
import pytest
import trimesh
from pydantic import ValidationError

from engine.fixtures import make_procedural_case
from engine.geometry import (
    EmptyRoiError,
    Roi,
    compute_clearance,
    load_mesh,
    roi_mask_from_sphere,
)


def _run(case):
    mask = roi_mask_from_sphere(case.prep.vertices, case.roi)
    return compute_clearance(case.prep, case.opposing, mask), mask


@pytest.mark.parametrize("gap", [0.6, 1.0, 1.2])
def test_gap_known_answer(gap):
    r, _ = _run(make_procedural_case(gap))
    assert abs(r.min_mm - gap) < 0.01
    assert r.min_point[0] == pytest.approx(4.5, abs=0.1)


def test_penetration_is_negative():
    r, _ = _run(make_procedural_case(-0.3))
    assert abs(r.min_mm - (-0.3)) < 0.01
    assert r.warnings == []


def test_inverted_normals_flipped():
    case = make_procedural_case(1.0)
    case.opposing.invert()
    r, _ = _run(case)
    assert r.min_mm == pytest.approx(1.0, abs=0.01)
    assert "opposing normals appear inverted; sign flipped" in r.warnings


def test_outside_roi_sentinel():
    r, mask = _run(make_procedural_case(1.0))
    assert r.distances.dtype == np.float32
    assert len(r.distances) == len(mask)
    assert np.all(r.distances[~mask] == 99.0)
    assert r.roi_vertex_count == mask.sum()


def test_empty_roi_raises():
    case = make_procedural_case(1.0)
    mask = roi_mask_from_sphere(case.prep.vertices, Roi(center=(100, 100, 100), radius_mm=2))
    with pytest.raises(EmptyRoiError):
        compute_clearance(case.prep, case.opposing, mask)


def test_roi_radius_validated():
    with pytest.raises(ValidationError):
        Roi(center=(0, 0, 0), radius_mm=20)


def test_large_mesh_under_2s():
    case = make_procedural_case(1.0, subdivisions=6)
    assert len(case.prep.vertices) > 150_000
    mask = roi_mask_from_sphere(case.prep.vertices, case.roi)
    start = time.perf_counter()
    r = compute_clearance(case.prep, case.opposing, mask)
    elapsed = time.perf_counter() - start
    print(f"compute_clearance: {elapsed:.3f}s")
    budget = 5.0 if os.environ.get("CI") == "true" else 2.0
    assert elapsed < budget
    assert abs(r.min_mm - 1.0) < 0.01


def test_stl_roundtrip_merges():
    case = make_procedural_case(1.0)
    loaded = load_mesh(case.prep.export(file_type="stl"))
    assert len(loaded.vertices) == len(case.prep.vertices)


# Open opposing meshes: a prep vertex whose closest opposing point is on the
# scan's open border has no opposing surface above it.


def _plane(half=5.0, z=1.0, n=11):
    """A finite square at height z, facing down towards the prep."""
    xs = np.linspace(-half, half, n)
    verts = np.array([(x, y, z) for y in xs for x in xs])
    faces = []
    for j in range(n - 1):
        for i in range(n - 1):
            a, b, c, d = j * n + i, j * n + i + 1, (j + 1) * n + i, (j + 1) * n + i + 1
            faces += [(a, c, b), (b, c, d)]
    mesh = trimesh.Trimesh(verts, np.array(faces), process=False)
    assert mesh.face_normals[0][2] < 0
    return mesh


def _points(pts):
    return trimesh.Trimesh(np.array(pts, dtype=float), np.zeros((0, 3), dtype=int), process=False)


def _under_plane():
    # Nine vertices 1 mm below the plane, well inside its border at |x|, |y| = 5.
    return [(x, y, 0.0) for x in (-1, 0, 1) for y in (-1, 0, 1)]


def test_vertex_beyond_open_border_does_not_set_the_minimum():
    # 2 mm past the border at x = 5 and 0.3 mm above the plane's level.
    prep = _points(_under_plane() + [(7.0, 0.0, 1.3)])
    r = compute_clearance(prep, _plane(), np.ones(10, dtype=bool))
    assert r.min_mm == pytest.approx(1.0, abs=1e-6)
    assert r.distances[9] == 99.0
    assert r.roi_vertex_count == 9
    assert "1 region vertex has no opposing surface above it; left out" in r.warnings


def test_vertex_over_the_surface_near_its_border_still_counts():
    prep = _points(_under_plane() + [(4.9, 4.9, 0.6)])
    r = compute_clearance(prep, _plane(), np.ones(10, dtype=bool))
    assert r.min_mm == pytest.approx(0.4, abs=1e-6)
    assert r.warnings == []


def test_vertices_beyond_the_rim_of_an_open_cap_are_left_out():
    sphere = trimesh.creation.icosphere(subdivisions=4, radius=4.0)
    sphere.apply_translation((0.0, 0.0, 5.0))
    keep = sphere.triangles_center[:, 2] < 3.5  # the lower cap, facing the prep
    cap = trimesh.Trimesh(sphere.vertices, sphere.faces[keep], process=True)
    prep = _points(
        [(x, y, 0.0) for x in (-0.5, 0, 0.5) for y in (-0.5, 0, 0.5)]
        + [(0.0, 0.0, 6.0), (3.0, 0.0, 5.0)]  # nearest the rim, above the cut
    )
    r = compute_clearance(prep, cap, np.ones(11, dtype=bool))
    assert r.min_mm == pytest.approx(1.0, abs=0.02)
    assert np.all(r.distances[9:] == 99.0)
    assert "2 region vertices have no opposing surface above them; left out" in r.warnings


def test_region_with_no_opposing_surface_raises():
    prep = _points([(8.0, 0.0, 1.0), (9.0, 0.0, 1.0)])
    with pytest.raises(EmptyRoiError):
        compute_clearance(prep, _plane(), np.ones(2, dtype=bool))


def _corner_fan(rays=9):
    """A quarter disc at z = 1 in x, y <= 0, facing down, whose convex corner
    at the origin is shared by a fan of faces; only the first and last of
    them have an edge on the open border."""
    import math

    angles = [math.pi + (math.pi / 2) * i / (rays - 1) for i in range(rays)]
    verts = [(0.0, 0.0, 1.0)]
    verts += [(math.cos(a), math.sin(a), 1.0) for a in angles]  # inner ring 1..rays
    verts += [(2 * math.cos(a), 2 * math.sin(a), 1.0) for a in angles]  # outer ring
    faces = []
    for i in range(rays - 1):
        p, q = 1 + i, 2 + i
        faces.append((0, q, p))
        faces += [(p, q, q + rays), (p, q + rays, p + rays)]
    mesh = trimesh.Trimesh(np.array(verts), np.array(faces), process=False)
    if mesh.face_normals[0][2] > 0:
        mesh.invert()
    return mesh


def test_closest_point_on_a_border_vertex_is_on_the_border():
    from engine.geometry import _on_open_border

    fan = _corner_fan()
    middle = 3 * 3  # fan face 3 of 0-7 around the corner: no border edge
    assert tuple(fan.faces[middle]).count(0) == 1
    closest = np.array([[0.0, 0.0, 1.0]])
    assert _on_open_border(fan, np.array([middle]), closest).tolist() == [True]


def test_vertex_beyond_a_convex_border_corner_is_left_out():
    fan = _corner_fan()
    prep = _points([(-1.0, -0.5, 0.0), (-0.5, -1.0, 0.0), (-1.2, -1.2, 0.0), (2.0, 2.0, 1.3)])
    r = compute_clearance(prep, fan, np.ones(4, dtype=bool))
    assert r.min_mm == pytest.approx(1.0, abs=1e-6)
    assert r.distances[3] == 99.0
