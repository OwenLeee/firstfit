from fastapi.testclient import TestClient

from engine.main import app
from engine.messages.schema import OPTION_LABELS
from engine.rx.vocab import (
    MATERIAL_ABBREVIATIONS,
    MATERIAL_DISPLAY_NAMES,
    MATERIAL_SYNONYMS,
    MATERIALS,
)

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


def test_material_abbreviations_expand_real_abbreviations_in_the_synonyms():
    assert MATERIAL_ABBREVIATIONS == {
        "fcz": "full-contour zirconia",
        "zr": "zirconia",
        "lds": "lithium disilicate",
        "pfm": "porcelain fused to metal",
        "fgc": "full gold crown",
        "fmc": "full metal crown",
    }
    synonyms = {t for terms in MATERIAL_SYNONYMS.values() for t in terms}
    assert set(MATERIAL_ABBREVIATIONS) <= synonyms


def test_material_abbreviations_route():
    r = client.get("/v1/materials/abbreviations")
    assert r.status_code == 200
    assert r.json() == MATERIAL_ABBREVIATIONS


def test_material_abbreviations_are_fixed_in_the_openapi_schema():
    schema = app.openapi()["components"]["schemas"]["MaterialAbbreviations"]
    assert set(schema["required"]) == set(MATERIAL_ABBREVIATIONS)
    assert {a: p["const"] for a, p in schema["properties"].items()} == MATERIAL_ABBREVIATIONS


def test_option_labels_route():
    r = client.get("/v1/messages/option-labels")
    assert r.status_code == 200
    assert r.json() == OPTION_LABELS


def test_option_labels_are_fixed_in_the_openapi_schema():
    schema = app.openapi()["components"]["schemas"]["OptionLabels"]
    assert set(schema["required"]) == set(OPTION_LABELS)
    assert {k: p["const"] for k, p in schema["properties"].items()} == OPTION_LABELS
