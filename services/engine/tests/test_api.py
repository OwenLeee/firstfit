import pytest
from fastapi.testclient import TestClient

from engine.fixtures import make_procedural_case
from engine.main import app, get_storage
from engine.storage import MemoryStorage


@pytest.fixture
def client():
    case = make_procedural_case(0.6)
    storage = MemoryStorage()
    storage.put("prep.stl", case.prep.export(file_type="stl"), "model/stl")
    storage.put("opp.stl", case.opposing.export(file_type="stl"), "model/stl")
    app.dependency_overrides[get_storage] = lambda: storage
    yield TestClient(app), case
    app.dependency_overrides.clear()


def _body(case, **over):
    body = {
        "prep_key": "prep.stl",
        "opposing_key": "opp.stl",
        "roi": case.roi.model_dump(),
    }
    body.update(over)
    return body


def test_post_clearance_200(client):
    c, case = client
    r = c.post("/v1/clearance", json=_body(case))
    assert r.status_code == 200
    data = r.json()
    assert data["min_clearance_mm"] == pytest.approx(0.6, abs=0.01)
    assert data["cached"] is False
    assert len(data["min_point"]) == 3
    assert data["roi_vertex_count"] > 0


def test_missing_key_404(client):
    c, case = client
    r = c.post("/v1/clearance", json=_body(case, prep_key="nope.stl"))
    assert r.status_code == 404


def test_empty_roi_422(client):
    c, case = client
    roi = {"center": [100.0, 100.0, 100.0], "radius_mm": 2.0}
    r = c.post("/v1/clearance", json=_body(case, roi=roi))
    assert r.status_code == 422
    assert r.json()["detail"] == "ROI contains no prep vertices"


@pytest.mark.parametrize("radius", [0.5, 15.1])
def test_radius_out_of_range_422(client, radius):
    c, case = client
    roi = {"center": [4.5, 0.0, 0.0], "radius_mm": radius}
    r = c.post("/v1/clearance", json=_body(case, roi=roi))
    assert r.status_code == 422
