import os
import time

import numpy as np
import pytest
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
