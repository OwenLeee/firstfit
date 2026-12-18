import pytest
from fastapi.testclient import TestClient

from engine.main import app, get_rx_extractor
from engine.rx.extractors import ExtractorResult

client = TestClient(app)


class FailingExtractor:
    mode = "live"

    def extract(self, notes: str) -> ExtractorResult:
        return ExtractorResult(None, None, None, None, 2, "ValidationError")


@pytest.fixture
def failing():
    app.dependency_overrides[get_rx_extractor] = lambda: FailingExtractor()
    yield
    app.dependency_overrides.clear()


def _body(structured=None, notes="#36 FCZ, A2, keep occl light pls"):
    return {"structured": structured or {}, "notes": notes, "case_tooth_fdi": 36}


def test_extract_storyline_200():
    r = client.post("/v1/rx/extract", json=_body())
    assert r.status_code == 200
    j = r.json()
    assert j["status"] == "done" and j["mode"] == "mock"
    assert j["merge"]["resolved_material"] == "zirconia"
    assert j["merge"]["issues"] == []


def test_extract_storyline_with_scenario_form_has_no_issues():
    # The API's fcz-auto scenario form; its storyline test pins the same one.
    form = {"fdi": 36, "restoration_type": "crown", "material": None, "shade": None}
    j = client.post("/v1/rx/extract", json=_body(form)).json()
    assert j["merge"]["resolved_material"] == "zirconia"
    assert j["merge"]["shade"]["value"] == "A2"
    assert j["merge"]["issues"] == []


def test_notes_too_long_422():
    assert client.post("/v1/rx/extract", json=_body(notes="x" * 4001)).status_code == 422


def test_failed_extraction_flags_material(failing):
    j = client.post("/v1/rx/extract", json=_body()).json()
    assert j["status"] == "failed"
    assert j["error"] == "ValidationError"
    mat = [i for i in j["merge"]["issues"] if i["field"] == "material" and i["type"] == "rx_low_confidence"]
    assert len(mat) == 1
    assert mat[0]["detail"] == "extraction failed: ValidationError"


def test_failed_extraction_with_structured_material_resolves(failing):
    j = client.post("/v1/rx/extract", json=_body({"material": "zirconia"})).json()
    assert j["status"] == "failed"
    assert j["merge"]["resolved_material"] == "zirconia"
    assert not [i for i in j["merge"]["issues"] if i["field"] == "material"]


def test_invalid_ai_mode_raises(monkeypatch):
    from engine.ai import ai_mode

    monkeypatch.setenv("AI_MODE", "bogus")
    with pytest.raises(ValueError):
        ai_mode()


def test_live_without_credentials_yields_failed_extraction(monkeypatch):
    monkeypatch.setenv("AI_MODE", "live")

    def boom():
        raise RuntimeError("no credentials")

    monkeypatch.setattr("engine.rx.extractors.anthropic_client", boom)
    j = client.post("/v1/rx/extract", json=_body()).json()
    assert j["status"] == "failed" and j["error"] == "RuntimeError"
    assert any(i["field"] == "material" for i in j["merge"]["issues"])


def test_extract_returns_material_mentions():
    j = client.post("/v1/rx/extract", json=_body(notes="zirc on 36, form says e.max")).json()
    assert j["material_mentions"] == [
        {"material": "zirconia", "text": "zirc", "start": 0, "end": 4},
        {"material": "lithium_disilicate", "text": "e.max", "start": 22, "end": 27},
    ]


def test_failed_extraction_still_returns_material_mentions(failing):
    j = client.post("/v1/rx/extract", json=_body()).json()
    assert j["status"] == "failed"
    assert j["material_mentions"] == [{"material": "zirconia", "text": "FCZ", "start": 4, "end": 7}]


def test_empty_notes_have_no_material_mentions():
    assert client.post("/v1/rx/extract", json=_body(notes="")).json()["material_mentions"] == []


def test_fdi_teeth_are_the_teeth_the_notes_are_checked_against():
    from engine.rx.validate import FDI_TEETH, VALID_FDI

    r = client.get("/v1/rx/teeth")
    assert r.status_code == 200
    assert r.json() == {"teeth": list(FDI_TEETH)}
    assert {str(t) for t in FDI_TEETH} == VALID_FDI
    assert len(FDI_TEETH) == 32
    assert FDI_TEETH[0] == 11 and FDI_TEETH[-1] == 48


def test_fdi_teeth_are_fixed_in_the_openapi_schema():
    from engine.rx.validate import FDI_TEETH

    schema = app.openapi()["components"]["schemas"]["FdiTeeth"]
    assert schema["required"] == ["teeth"]
    assert schema["properties"]["teeth"]["items"]["enum"] == list(FDI_TEETH)
