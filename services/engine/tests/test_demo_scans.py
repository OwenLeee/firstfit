"""The demo scans' minimum must be on the prepared tooth.

The generated stand-ins always run. The Bits2Bites scans are not in git, so
those run only where data/cases holds them.
"""

import json
from pathlib import Path

import pytest

from engine.data_prep import require_min_on_tooth
from engine.fixtures import PREP_X, TOOTH_RADIUS_MM, make_procedural_case
from engine.geometry import Roi, compute_clearance, load_mesh, roi_mask_from_sphere

CASES = Path(__file__).resolve().parents[3] / "data" / "cases"


@pytest.mark.parametrize("gap", [0.6, 1.2])
def test_generated_scan(gap):
    case = make_procedural_case(gap)
    r = compute_clearance(
        case.prep, case.opposing, roi_mask_from_sphere(case.prep.vertices, case.roi)
    )
    half = TOOTH_RADIUS_MM + 0.1
    square = [(PREP_X - half, -half), (PREP_X + half, -half), (PREP_X + half, half),
              (PREP_X - half, half)]
    require_min_on_tooth(r, square)


@pytest.mark.parametrize(("name", "expected_mm"), [("b2b-flagged", 0.60), ("b2b-passed", 1.20)])
def test_real_scan(name, expected_mm):
    folder = CASES / name
    if not folder.is_dir():
        pytest.skip(f"{name} is not prepared here")
    meta = json.loads((folder / "case.json").read_text())
    assert "toothOutline" in meta, f"{name} is an old copy: prepare it again (data/README.md)"
    prep = load_mesh((folder / "prep.stl").read_bytes())
    opposing = load_mesh((folder / "opposing.stl").read_bytes())
    r = compute_clearance(prep, opposing, roi_mask_from_sphere(prep.vertices, Roi(**meta["roi"])))
    require_min_on_tooth(r, meta["toothOutline"])
    assert r.min_mm == pytest.approx(expected_mm, abs=0.005)
