import numpy as np
import pytest

from engine.data_prep import DEFAULT_TAPER_MM, occlusal_direction, simulate_prep
from engine.fixtures import make_procedural_case
from engine.geometry import compute_clearance, roi_mask_from_sphere


def _r(vertices, roi):
    return np.linalg.norm(np.asarray(vertices) - np.asarray(roi.center), axis=1)


def test_reduction_increases_clearance():
    case = make_procedural_case(0.6)
    prepped = simulate_prep(case.prep, case.opposing, case.roi, reduction_mm=0.6)
    mask = roi_mask_from_sphere(prepped.vertices, case.roi)
    r = compute_clearance(prepped, case.opposing, mask)
    assert r.min_mm == pytest.approx(1.2, abs=0.05)
    assert r.warnings == []


def test_vertices_beyond_taper_unchanged():
    case = make_procedural_case(0.6)
    before = case.prep.vertices.copy()
    prepped = simulate_prep(case.prep, case.opposing, case.roi, reduction_mm=0.6)
    beyond = _r(before, case.roi) >= case.roi.radius_mm + DEFAULT_TAPER_MM
    assert beyond.any()
    np.testing.assert_array_equal(prepped.vertices[beyond], before[beyond])
    np.testing.assert_array_equal(case.prep.vertices, before)  # input not modified


def test_roi_vertices_move_by_full_reduction():
    case = make_procedural_case(0.6)
    mask = roi_mask_from_sphere(case.prep.vertices, case.roi)
    d = occlusal_direction(case.prep, case.opposing, mask)
    prepped = simulate_prep(case.prep, case.opposing, case.roi, reduction_mm=0.6)
    moved = prepped.vertices[mask] - case.prep.vertices[mask]
    np.testing.assert_allclose(moved, np.broadcast_to(-0.6 * d, moved.shape), atol=1e-9)


def test_direction_points_to_opposing():
    case = make_procedural_case(0.6)
    mask = roi_mask_from_sphere(case.prep.vertices, case.roi)
    d = occlusal_direction(case.prep, case.opposing, mask)
    assert np.linalg.norm(d) == pytest.approx(1.0)
    np.testing.assert_allclose(d, (0.0, 0.0, 1.0), atol=0.05)
