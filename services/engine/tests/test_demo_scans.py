"""The demo scans' region and minimum must be on the prepared tooth.

The generated stand-ins always run. The Bits2Bites scans are not in git, so
those run only where data/cases holds them.
"""

import json
from pathlib import Path

import pytest

from engine.data_prep import require_region_on_tooth
from engine.fixtures import PREP_X, TOOTH_RADIUS_MM, make_procedural_case
from engine.geometry import Roi, compute_clearance, load_mesh, roi_mask_from_sphere

CASES = Path(__file__).resolve().parents[3] / "data" / "cases"


@pytest.mark.parametrize("gap", [0.6, 1.2])
def test_generated_scan(gap):
    case = make_procedural_case(gap)
    region = roi_mask_from_sphere(case.prep.vertices, case.roi)
    r = compute_clearance(case.prep, case.opposing, region)
    half = TOOTH_RADIUS_MM + 0.1
    square = [(PREP_X - half, -half), (PREP_X + half, -half), (PREP_X + half, half),
              (PREP_X - half, half)]
    require_region_on_tooth(case.prep, region, r, square)


def _read_meta(folder):
    """The folder's case.json, or a failure that says what to do."""
    path = folder / "case.json"
    redo = "prepare it again (data/README.md)"
    if not path.is_file():
        pytest.fail(f"{folder.name} has no case.json: {redo}")
    meta = json.loads(path.read_text())
    if "toothOutline" not in meta:
        pytest.fail(f"{folder.name} is an old copy: {redo}")
    return meta


def test_unusable_scan_folder_says_what_to_do(tmp_path):
    with pytest.raises(pytest.fail.Exception, match="has no case.json: prepare it again"):
        _read_meta(tmp_path)
    (tmp_path / "case.json").write_text("{}")
    with pytest.raises(pytest.fail.Exception, match="is an old copy: prepare it again"):
        _read_meta(tmp_path)


@pytest.mark.parametrize(("name", "expected_mm"), [("b2b-flagged", 0.60), ("b2b-passed", 1.20)])
def test_real_scan(name, expected_mm):
    folder = CASES / name
    if not folder.is_dir():
        pytest.skip(f"{name} is not prepared here")
    meta = _read_meta(folder)
    prep = load_mesh((folder / "prep.stl").read_bytes())
    opposing = load_mesh((folder / "opposing.stl").read_bytes())
    region = roi_mask_from_sphere(prep.vertices, Roi(**meta["roi"]))
    r = compute_clearance(prep, opposing, region)
    require_region_on_tooth(prep, region, r, meta["toothOutline"])
    assert r.min_mm == pytest.approx(expected_mm, abs=0.005)
