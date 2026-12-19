import pytest
from pydantic import ValidationError

from engine.rx.merge import merge_rx
from engine.rx.schema import (
    ExtractedUnit,
    MaterialField,
    RxLlmOutput,
    StrField,
    StructuredRx,
)
from engine.rx.validate import validate_llm_output
from engine.rx.vocab import (
    find_material_mention_spans,
    find_material_mentions,
    normalize_material,
)


def sf(value=None, span=None, conf=0.0):
    return StrField(value=value, evidence_span=span, confidence=conf)


def mf(value=None, span=None, conf=0.0):
    return MaterialField(value=value, evidence_span=span, confidence=conf)


def unit(fdi=None, material=None, shade=None, restoration=None):
    return ExtractedUnit(
        fdi=fdi or sf(),
        restoration_type=restoration or sf(),
        material=material or mf(),
        shade=shade or sf(),
    )


def llm(*units):
    return RxLlmOutput(units=list(units))


def issues(res):
    return {(i.type, i.field) for i in res.issues}


# vocab / schema / validation


def test_fcz_maps_to_zirconia():
    assert find_material_mentions("#36 FCZ, A2, keep occl light pls") == [("zirconia", "FCZ")]


def test_normalize_structured():
    assert normalize_material("e.max") == "lithium_disilicate"
    assert normalize_material("Zirconia") == "zirconia"
    assert normalize_material("porcelain") == "other"
    assert normalize_material(None) is None


def test_brand_names_map_to_material():
    assert find_material_mentions("Katana crown on 36") == [("zirconia", "Katana")]
    assert find_material_mentions("Lava Plus crown for 47") == [("zirconia", "Lava Plus")]
    # The longer brand wins over the "e.max" it contains.
    assert normalize_material("IPS e.max ZirCAD") == "zirconia"
    # Lava Ultimate is a resin nano-ceramic, not zirconia.
    assert find_material_mentions("Lava Ultimate onlay") == []


def test_rx_prompt_lists_brand_glossary():
    from engine.rx.extractors import RX_SYSTEM_PROMPT

    assert "katana" in RX_SYSTEM_PROMPT
    assert "without a tooth number" in RX_SYSTEM_PROMPT


def test_cjk_and_word_boundary():
    assert find_material_mentions("請用氧化鋯") == [("zirconia", "氧化鋯")]
    assert find_material_mentions("zrx") == []


def spans(notes):
    return [(m.material, m.text, m.start, m.end) for m in find_material_mention_spans(notes)]


def test_mention_spans_for_abbreviation_and_synonym():
    assert spans("#36 FCZ, A2") == [("zirconia", "FCZ", 4, 7)]
    assert spans("zirc pls, form says e.max") == [
        ("zirconia", "zirc", 0, 4),
        ("lithium_disilicate", "e.max", 20, 25),
    ]


def test_mention_spans_for_brand_and_cjk():
    assert spans("Katana crown on 36") == [("zirconia", "Katana", 0, 6)]
    assert spans("請用氧化鋯") == [("zirconia", "氧化鋯", 2, 5)]


def test_mention_spans_prefer_the_longest_term():
    # "IPS e.max ZirCAD" is zirconia, not the lithium disilicate "e.max" inside it.
    assert spans("IPS e.max ZirCAD crown") == [("zirconia", "IPS e.max ZirCAD", 0, 16)]
    assert spans("ips e.max onlay") == [("lithium_disilicate", "ips e.max", 0, 9)]


def test_mention_spans_slice_back_to_the_notes():
    notes = "請用氧化鋯 or Lava Plus; not PFM, maybe full-contour zirconia / emax"
    found = find_material_mention_spans(notes)
    assert len(found) == 5
    for m in found:
        assert notes[m.start : m.end] == m.text
    assert [(m.material, m.text) for m in found] == find_material_mentions(notes)


def test_mention_spans_empty_without_terms():
    assert spans("") == []
    assert spans("zrx crown, Lava Ultimate") == []


def test_span_not_in_notes_is_dropped():
    out = llm(unit(material=mf("zirconia", "zirconia", 0.9)))
    fixed, dropped = validate_llm_output(out, "#36 FCZ")
    assert fixed.units[0].material.value is None
    assert fixed.units[0].material.confidence == 0.0
    assert dropped == ["units[0].material"]


def test_span_is_case_sensitive():
    out = llm(unit(material=mf("zirconia", "fcz", 0.9)))
    _, dropped = validate_llm_output(out, "FCZ")
    assert dropped == ["units[0].material"]


def test_valid_span_kept():
    out = llm(unit(material=mf("zirconia", "FCZ", 0.9)))
    fixed, dropped = validate_llm_output(out, "#36 FCZ")
    assert dropped == []
    assert fixed.units[0].material.value == "zirconia"


def test_value_without_span_dropped():
    out = llm(unit(shade=sf("A2", None, 0.9)))
    _, dropped = validate_llm_output(out, "A2")
    assert dropped == ["units[0].shade"]


def test_invalid_fdi_dropped():
    out = llm(unit(fdi=sf("19", "19", 0.9)))
    fixed, dropped = validate_llm_output(out, "tooth 19")
    assert fixed.units[0].fdi.value is None
    assert dropped == ["units[0].fdi"]


def test_confidence_out_of_range_rejected():
    with pytest.raises(ValidationError):
        MaterialField(value="zirconia", evidence_span="x", confidence=1.5)


# merge, one per table row


def test_same_value_uses_structured():
    res = merge_rx(
        StructuredRx(material="zirconia"),
        llm(unit(fdi=sf("36", "36", 0.9), material=mf("zirconia", "FCZ", 0.9))),
        36,
    )
    assert res.material.source == "structured"
    assert res.resolved_material == "zirconia"
    assert ("rx_conflict", "material") not in issues(res)


def test_conflict_e_max_vs_zirc():
    res = merge_rx(
        StructuredRx(material="e.max"),
        llm(unit(fdi=sf("36", "36", 0.9), material=mf("zirconia", "zirc", 0.95))),
        36,
    )
    assert ("rx_conflict", "material") in issues(res)
    assert set(res.candidate_materials) == {"zirconia", "lithium_disilicate"}
    assert res.resolved_material is None


def test_structured_present_llm_absent():
    res = merge_rx(StructuredRx(material="pfm"), llm(unit()), 36)
    assert res.material.value == "pfm"
    assert res.material.source == "structured"
    assert res.resolved_material == "pfm"
    assert ("rx_missing", "material") not in issues(res)


def test_structured_absent_llm_confident():
    res = merge_rx(
        StructuredRx(),
        llm(unit(material=mf("zirconia", "FCZ", 0.8))),
        36,
    )
    assert res.material.source == "llm"
    assert res.material.evidence_span == "FCZ"
    assert res.resolved_material == "zirconia"


def test_structured_absent_llm_low_confidence():
    res = merge_rx(StructuredRx(), llm(unit(material=mf("zirconia", "FCZ", 0.79))), 36)
    assert ("rx_low_confidence", "material") in issues(res)
    assert res.candidate_materials == ["zirconia"]
    assert res.resolved_material is None


def test_structured_absent_llm_other():
    res = merge_rx(StructuredRx(), llm(unit(material=mf("other", "porcelain", 0.95))), 36)
    assert ("rx_low_confidence", "material") in issues(res)
    assert res.candidate_materials == []
    assert res.resolved_material is None


def test_structured_other_llm_absent():
    res = merge_rx(StructuredRx(material="porcelain"), llm(unit()), 36)
    assert ("rx_low_confidence", "material") in issues(res)
    assert res.resolved_material is None
    assert res.candidate_materials == []


def test_structured_other_llm_specific_conflicts():
    res = merge_rx(
        StructuredRx(material="porcelain"),
        llm(unit(material=mf("zirconia", "FCZ", 0.95))),
        36,
    )
    assert ("rx_conflict", "material") in issues(res)
    assert res.resolved_material is None
    assert "other" not in res.candidate_materials


def test_both_absent_missing():
    res = merge_rx(StructuredRx(), llm(unit()), 36)
    assert ("rx_missing", "material") in issues(res)
    assert res.candidate_materials == []
    assert res.resolved_material is None


def test_no_llm_output():
    res = merge_rx(StructuredRx(shade="A2"), None, 36)
    assert res.shade.value == "A2"
    assert ("rx_missing", "material") in issues(res)


def test_unit_choice_by_case_tooth():
    res = merge_rx(
        StructuredRx(),
        llm(
            unit(fdi=sf("46", "46", 0.9), material=mf("pfm", "PFM", 0.9)),
            unit(fdi=sf("36", "36", 0.9), material=mf("zirconia", "FCZ", 0.9)),
        ),
        36,
    )
    assert res.resolved_material == "zirconia"


def test_multiple_units_none_match():
    res = merge_rx(
        StructuredRx(),
        llm(
            unit(fdi=sf("46", "46", 0.9), material=mf("pfm", "PFM", 0.9)),
            unit(fdi=sf("47", "47", 0.9), material=mf("zirconia", "FCZ", 0.9)),
        ),
        36,
    )
    assert res.resolved_material is None
    assert ("rx_missing", "material") in issues(res)


def test_shade_conflict_does_not_affect_material():
    res = merge_rx(
        StructuredRx(material="zirconia", shade="A2"),
        llm(unit(shade=sf("A3", "A3", 0.9))),
        36,
    )
    assert ("rx_conflict", "shade") in issues(res)
    assert res.resolved_material == "zirconia"


def test_fdi_mismatch_conflicts():
    res = merge_rx(
        StructuredRx(),
        llm(unit(fdi=sf("46", "46", 0.95), material=mf("zirconia", "FCZ", 0.9))),
        36,
    )
    assert ("rx_conflict", "fdi") in issues(res)


def test_structured_fdi_matches_llm():
    res = merge_rx(
        StructuredRx(fdi=36),
        llm(unit(fdi=sf("36", "36", 0.9))),
        36,
    )
    assert res.fdi.source == "structured"
    assert ("rx_conflict", "fdi") not in issues(res)


def test_storyline_fcz_resolves():
    res = merge_rx(
        StructuredRx(),
        llm(
            unit(
                fdi=sf("36", "#36", 0.95),
                restoration=sf("crown", "crown", 0.9),
                material=mf("zirconia", "FCZ", 0.93),
                shade=sf("A2", "A2", 0.97),
            )
        ),
        36,
    )
    assert res.resolved_material == "zirconia"
    assert res.issues == []


@pytest.mark.parametrize(
    "m", ["zirconia", "lithium_disilicate", "pfm", "full_metal", "other"]
)
def test_normalize_round_trips_canonical(m):
    assert normalize_material(m) == m
    assert normalize_material(m.upper()) == m
    assert normalize_material(m.replace("_", " ")) == m


def test_normalize_two_materials_is_other():
    assert normalize_material("PFM/zirconia") == "other"
    assert normalize_material("zirc or ZR") == "zirconia"


# evidence must support the value it is attached to


def test_material_span_naming_another_material_is_dropped():
    notes = "PFM crown on 36, patient's 37 is zirconia"
    out = llm(unit(material=mf("pfm", "zirconia", 0.9)))
    fixed, dropped = validate_llm_output(out, notes)
    assert fixed.units[0].material.value is None
    assert dropped == ["units[0].material"]


def test_material_span_without_a_material_term_is_dropped():
    out = llm(unit(material=mf("zirconia", "crown", 0.9)))
    _, dropped = validate_llm_output(out, "FCZ crown on 36")
    assert dropped == ["units[0].material"]


def test_material_span_with_brand_name_is_kept():
    out = llm(unit(material=mf("zirconia", "Katana crown", 0.9)))
    fixed, dropped = validate_llm_output(out, "Katana crown on 36")
    assert dropped == []
    assert fixed.units[0].material.value == "zirconia"


def test_other_material_needs_only_a_span_in_the_notes():
    out = llm(unit(material=mf("other", "porcelain", 0.9)))
    _, dropped = validate_llm_output(out, "porcelain crown")
    assert dropped == []


def test_fdi_span_without_that_tooth_is_dropped():
    out = llm(unit(fdi=sf("36", "37", 0.9)))
    fixed, dropped = validate_llm_output(out, "crown on 37")
    assert fixed.units[0].fdi.value is None
    assert dropped == ["units[0].fdi"]


def test_fdi_span_with_a_longer_number_is_dropped():
    out = llm(unit(fdi=sf("36", "136", 0.9)))
    _, dropped = validate_llm_output(out, "order 136")
    assert dropped == ["units[0].fdi"]


@pytest.mark.parametrize("span", ["36", "#36", "tooth 36", "36 號牙"])
def test_fdi_span_with_that_tooth_is_kept(span):
    out = llm(unit(fdi=sf("36", span, 0.9)))
    _, dropped = validate_llm_output(out, f"crown {span}")
    assert dropped == []


def test_model_material_held_when_notes_name_two_materials():
    notes = "PFM crown on 36, patient's 37 is zirconia"
    res = merge_rx(
        StructuredRx(),
        llm(unit(fdi=sf("36", "36", 0.9), material=mf("zirconia", "zirconia", 0.9))),
        36,
        notes=notes,
    )
    assert res.resolved_material is None
    assert res.material.source == "llm"
    assert res.candidate_materials == ["zirconia"]
    assert ("rx_low_confidence", "material") in issues(res)


def test_model_material_resolves_when_notes_name_one_material():
    notes = "zirc or ZR crown on 36"
    res = merge_rx(
        StructuredRx(),
        llm(unit(material=mf("zirconia", "ZR", 0.9))),
        36,
        notes=notes,
    )
    assert res.resolved_material == "zirconia"
    assert ("rx_low_confidence", "material") not in issues(res)


def test_structured_material_resolves_even_when_notes_name_two_materials():
    res = merge_rx(
        StructuredRx(material="pfm"),
        llm(unit(material=mf("pfm", "PFM", 0.9))),
        36,
        notes="PFM on 36, 37 is zirconia",
    )
    assert res.resolved_material == "pfm"


def test_extraction_holds_a_material_read_from_notes_naming_two():
    from engine.rx.extractors import ExtractorResult
    from engine.rx.schema import RxExtractRequest
    from engine.rx.service import run_rx_extraction

    class Fixed:
        mode = "live"

        def extract(self, notes):
            out = llm(unit(fdi=sf("36", "36", 0.9), material=mf("zirconia", "zirconia", 0.9)))
            return ExtractorResult(out, "test", None, None, 1, None)

    notes = "PFM crown on 36, patient's 37 is zirconia"
    resp = run_rx_extraction(
        RxExtractRequest(structured=StructuredRx(), notes=notes, case_tooth_fdi=36), Fixed()
    )
    assert resp.merge.resolved_material is None
    assert resp.merge.candidate_materials == ["zirconia"]
    assert ("rx_low_confidence", "material") in issues(resp.merge)
