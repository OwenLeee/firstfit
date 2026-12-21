import json
import sys

import numpy as np
import pytest

from engine import data_prep
from engine.data_prep import (
    DEFAULT_TAPER_MM,
    EDGE_BLEND_MM,
    inside_outline_mm,
    occlusal_coverage,
    occlusal_direction,
    require_min_on_tooth,
    simulate_prep,
)
from engine.fixtures import PREP_X, make_procedural_case
from engine.geometry import Roi, compute_clearance, roi_mask_from_sphere

# A square around the prepared tooth. The neighbours start at x = 0.5 and 8.5.
OUTLINE = [(0.4, -4.4), (8.6, -4.4), (8.6, 4.4), (0.4, 4.4)]


def _r(vertices, roi):
    return np.linalg.norm(np.asarray(vertices) - np.asarray(roi.center), axis=1)


def test_reduction_increases_clearance():
    case = make_procedural_case(0.6)
    prepped = simulate_prep(case.prep, case.opposing, case.roi, OUTLINE, reduction_mm=0.6)
    mask = roi_mask_from_sphere(prepped.vertices, case.roi)
    r = compute_clearance(prepped, case.opposing, mask)
    assert r.min_mm == pytest.approx(1.2, abs=0.05)
    assert r.warnings == []


def test_vertices_beyond_taper_unchanged():
    case = make_procedural_case(0.6)
    before = case.prep.vertices.copy()
    prepped = simulate_prep(case.prep, case.opposing, case.roi, OUTLINE, reduction_mm=0.6)
    beyond = _r(before, case.roi) >= case.roi.radius_mm + DEFAULT_TAPER_MM
    assert beyond.any()
    np.testing.assert_array_equal(prepped.vertices[beyond], before[beyond])
    np.testing.assert_array_equal(case.prep.vertices, before)  # input not modified


def test_roi_vertices_move_by_full_reduction():
    case = make_procedural_case(0.6)
    mask = roi_mask_from_sphere(case.prep.vertices, case.roi)
    d = occlusal_direction(case.prep, case.opposing, mask)
    prepped = simulate_prep(case.prep, case.opposing, case.roi, OUTLINE, reduction_mm=0.6)
    mask &= inside_outline_mm(case.prep.vertices, OUTLINE) >= EDGE_BLEND_MM
    moved = prepped.vertices[mask] - case.prep.vertices[mask]
    np.testing.assert_allclose(moved, np.broadcast_to(-0.6 * d, moved.shape), atol=1e-9)


def test_direction_points_to_opposing():
    case = make_procedural_case(0.6)
    mask = roi_mask_from_sphere(case.prep.vertices, case.roi)
    d = occlusal_direction(case.prep, case.opposing, mask)
    assert np.linalg.norm(d) == pytest.approx(1.0)
    np.testing.assert_allclose(d, (0.0, 0.0, 1.0), atol=0.05)


def test_nothing_outside_the_outline_moves():
    # A region this wide takes in both neighbours, which must still not be cut.
    case = make_procedural_case(0.6)
    roi = Roi(center=case.roi.center, radius_mm=9.0)
    prepped = simulate_prep(case.prep, case.opposing, roi, OUTLINE, reduction_mm=0.6)
    outside = inside_outline_mm(case.prep.vertices, OUTLINE) <= 0
    assert (roi_mask_from_sphere(case.prep.vertices, roi) & outside).any()
    np.testing.assert_array_equal(prepped.vertices[outside], case.prep.vertices[outside])
    assert (prepped.vertices[~outside] != case.prep.vertices[~outside]).any()


def test_inside_outline_distance_and_direction_of_travel():
    points = np.array([(4.5, 0.0, 7.0), (0.9, 0.0, 0.0), (0.0, 0.0, 0.0)])
    expected = (4.1, 0.5, -0.4)
    np.testing.assert_allclose(inside_outline_mm(points, OUTLINE), expected)
    np.testing.assert_allclose(inside_outline_mm(points, OUTLINE[::-1]), expected)


@pytest.mark.parametrize(
    "outline",
    [
        OUTLINE[:2],
        [(0.0, 0.0), (4.0, 0.0), (1.0, 1.0), (0.0, 4.0)],  # a dent at (1, 1)
        [(0.0, 0.0), (1.0, 0.0), (2.0, 0.0)],
    ],
)
def test_outline_must_be_convex(outline):
    with pytest.raises(ValueError, match="outline"):
        inside_outline_mm(np.zeros((1, 3)), outline)


def test_minimum_on_the_tooth_is_accepted():
    case = make_procedural_case(0.6)
    r = compute_clearance(
        case.prep, case.opposing, roi_mask_from_sphere(case.prep.vertices, case.roi)
    )
    require_min_on_tooth(r, OUTLINE)


def test_minimum_on_a_neighbour_is_refused():
    # The neighbours have 0.3 mm of room, the prepared tooth 0.6 mm.
    case = make_procedural_case(0.6)
    roi = Roi(center=case.roi.center, radius_mm=10.0)
    r = compute_clearance(case.prep, case.opposing, roi_mask_from_sphere(case.prep.vertices, roi))
    assert abs(r.min_point[0] - PREP_X) > 8
    with pytest.raises(ValueError, match="not on the prepared tooth"):
        require_min_on_tooth(r, OUTLINE)


def test_coverage_is_the_share_of_the_chewing_surface():
    case = make_procedural_case(0.6)
    up = np.array([0.0, 0.0, 1.0])
    assert occlusal_coverage(case.prep, case.roi, OUTLINE, up) == pytest.approx(1.0)
    small = Roi(center=(PREP_X, 0.0, 4.0), radius_mm=1.0)
    assert 0 < occlusal_coverage(case.prep, small, OUTLINE, up) < 0.2


def _run_main(monkeypatch, tmp_path, radius):
    case = make_procedural_case(0.6)
    case.prep.export(tmp_path / "lower.stl")
    case.opposing.export(tmp_path / "upper.stl")
    flat = [str(c) for point in OUTLINE for c in point]
    argv = ["data_prep", "--prep-arch", str(tmp_path / "lower.stl")]
    argv += ["--opposing", str(tmp_path / "upper.stl"), "--center", str(PREP_X), "0", "0"]
    argv += ["--radius", str(radius), "--outline", *flat, "--reduction", "0.6"]
    argv += ["--fdi", "36", "--out", str(tmp_path / "out")]
    monkeypatch.setattr(sys, "argv", argv)
    data_prep.main()


def test_command_writes_the_case(monkeypatch, tmp_path, capsys):
    _run_main(monkeypatch, tmp_path, 4.2)
    meta = json.loads((tmp_path / "out" / "case.json").read_text())
    assert meta["measuredMinMm"] == pytest.approx(1.2, abs=0.05)
    assert meta["toothOutline"] == [list(p) for p in OUTLINE]
    assert json.loads(capsys.readouterr().out)["regionVerticesOffTooth"] == 0


def test_command_writes_nothing_when_the_minimum_is_on_a_neighbour(monkeypatch, tmp_path):
    with pytest.raises(ValueError, match="not on the prepared tooth"):
        _run_main(monkeypatch, tmp_path, 10.0)
    assert not (tmp_path / "out").exists()
