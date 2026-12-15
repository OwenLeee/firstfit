import pytest

from engine.fixtures import make_procedural_case
from engine.geometry import Roi
from engine.service import ClearanceRequest, run_clearance
from engine.storage import MemoryStorage


@pytest.fixture(scope="module")
def case():
    return make_procedural_case(0.6)


@pytest.fixture
def storage(case):
    s = MemoryStorage()
    s.put("prep.stl", case.prep.export(file_type="stl"), "model/stl")
    s.put("opp.stl", case.opposing.export(file_type="stl"), "model/stl")
    return s


def _req(case, **roi_over):
    roi = case.roi.model_copy(update=roi_over)
    return ClearanceRequest(prep_key="prep.stl", opposing_key="opp.stl", roi=roi)


def test_flagged_case_result(storage, case):
    res = run_clearance(storage, _req(case))
    assert res.min_clearance_mm == pytest.approx(0.6, abs=0.01)
    assert storage.exists(res.heatmap_key)
    assert res.heatmap_key == f"qc/{res.input_hash}.glb"
    assert res.cached is False


def test_second_call_cached(storage, case):
    first = run_clearance(storage, _req(case))
    second = run_clearance(storage, _req(case))
    assert second.cached is True
    assert second.input_hash == first.input_hash
    assert second.min_clearance_mm == first.min_clearance_mm


def test_roi_change_misses_cache(storage, case):
    a = run_clearance(storage, _req(case))
    b = run_clearance(storage, _req(case, radius_mm=4.0))
    assert b.input_hash != a.input_hash
    assert b.cached is False
