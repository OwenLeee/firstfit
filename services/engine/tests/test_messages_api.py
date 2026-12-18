from fastapi.testclient import TestClient

from engine.main import app
from engine.rx.vocab import MATERIAL_DISPLAY_NAMES, MATERIALS

client = TestClient(app)

RENDER = {
    "template_id": "clearance-below-threshold",
    "version": 1,
    "language": "en",
    "values": {"tooth_fdi": 36, "measured_mm": 0.6004, "threshold_mm": 1.0, "material": "zirconia"},
    "finding_id": "f1",
}
FINDING = {"id": "f1", "type": "clearance", "tooth_fdi": 36, "measured_mm": 0.6004,
           "threshold_mm": 1.0, "material": "zirconia"}


def test_render_200():
    r = client.post("/v1/messages/render", json=RENDER)
    assert r.status_code == 200
    j = r.json()
    assert "0.60 mm" in j["message"]["body"] and j["guardrail"]["passed"] is True


def test_render_unknown_template_404():
    assert client.post("/v1/messages/render", json={**RENDER, "version": 2}).status_code == 404


def test_draft_mock_200():
    r = client.post("/v1/messages/draft", json={"findings": [FINDING], "language": "en"})
    assert r.status_code == 200
    j = r.json()
    assert j["source"] == "llm" and j["mode"] == "mock" and j["guardrail"]["passed"] is True


def test_check_returns_violations():
    msg = {"subject": "s", "body": "A mistake.", "cited_findings": [],
           "options": [{"key": "call_me", "label": "c", "consequence": "c"}]}
    r = client.post("/v1/messages/check", json={"message": msg, "findings": [FINDING]})
    assert r.status_code == 200
    v = r.json()["violations"]
    assert "forbidden_phrase:mistake" in v and "missing_option:rescan" in v
    assert "measurement_not_cited:f1" in v


def test_material_names_are_the_names_messages_use():
    r = client.get("/v1/materials/display-names")
    assert r.status_code == 200
    assert r.json() == MATERIAL_DISPLAY_NAMES
    assert r.json()["lithium_disilicate"] == "lithium disilicate (e.max)"


def test_material_names_are_fixed_in_the_openapi_schema():
    schema = app.openapi()["components"]["schemas"]["MaterialDisplayNames"]
    assert set(schema["required"]) == set(MATERIALS)
    assert {m: p["const"] for m, p in schema["properties"].items()} == MATERIAL_DISPLAY_NAMES
