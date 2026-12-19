import json
import re

import anthropic
import httpx2

from engine.messages.drafter import (
    ClaudeDrafter,
    DrafterResult,
    MockDrafter,
    _ways_forward,
    draft_message,
)
from engine.messages.guardrail import check_message
from engine.messages.schema import (
    DecisionDraft,
    DecisionOption,
    DraftRequest,
    OPTION_LABELS,
    FindingContext,
    TemplateValues,
)
from engine.messages.templates import fallback_draft, render_template


def _finding(measured=0.6004, fid="f1"):
    return FindingContext(
        id=fid, type="clearance", tooth_fdi=36, measured_mm=measured, threshold_mm=1.0,
        material="zirconia",
    )


def _draft(body="The scan shows 0.60 mm of clearance.", proceed="The clearance guarantee won't apply to tooth 36.",
           keys=("rescan", "proceed", "call_me"), subject="Tooth 36"):
    cons = {"rescan": "Same date.", "proceed": proceed, "call_me": "We call."}
    return DecisionDraft(
        subject=subject,
        body=body,
        options=[DecisionOption(key=k, label=k, consequence=cons[k]) for k in keys],
        cited_findings=["f1"],
    )


def test_template_renders_storyline():
    values = TemplateValues(tooth_fdi=36, measured_mm=0.6004, threshold_mm=1.0, material="zirconia")
    msg = render_template("clearance-below-threshold", 1, "en", values, "f1")
    assert "0.60 mm" in msg.body and "1.0 mm" in msg.body and "zirconia" in msg.body
    assert msg.subject == "Tooth 36: occlusal clearance below 1.0 mm — your choice"
    assert check_message(msg, [_finding()]).passed


def test_guardrail_flags_blame():
    r = check_message(_draft(body="This is a mistake. 0.60 mm"), [_finding()])
    assert not r.passed and "forbidden_phrase:mistake" in r.violations


def test_guardrail_matches_whole_words():
    assert check_message(_draft(body="By default we start the design. 0.60 mm"), [_finding()]).passed
    r = check_message(_draft(body="It is not your fault. 0.60 mm"), [_finding()])
    assert "forbidden_phrase:fault" in r.violations


def test_guardrail_needs_both_options():
    r = check_message(_draft(keys=("call_me",), proceed=""), [_finding()])
    assert "missing_option:rescan" in r.violations
    assert "missing_option:proceed" in r.violations


def test_guardrail_needs_measurement():
    r = check_message(_draft(body="The clearance is low."), [_finding()])
    assert r.violations == ["measurement_not_cited:f1"]


def test_guardrail_needs_guarantee_on_proceed():
    r = check_message(_draft(proceed="We start the design now."), [_finding()])
    assert r.violations == ["proceed_consequence_missing_guarantee"]


def test_negative_measurement_cited():
    f = _finding(-0.20)
    assert check_message(_draft(body="Clearance is -0.20 mm."), [f]).passed
    assert fallback_draft([f]).body.count("-0.20 mm") == 1
    assert check_message(fallback_draft([f]), [f]).passed


class FailingDrafter:
    mode = "mock"

    def __init__(self):
        self.feedbacks = []

    def draft(self, findings, language, feedback):
        self.feedbacks.append(feedback)
        return DrafterResult(_draft(body="This is a mistake."), None, None, None, None)


def test_draft_retries_with_feedback_then_falls_back():
    d = FailingDrafter()
    resp = draft_message(DraftRequest(findings=[_finding()], language="en"), d)
    assert resp.source == "template" and resp.attempts == 2
    assert resp.guardrail.passed
    assert d.feedbacks[0] is None and d.feedbacks[1]


class RaisingDrafter:
    mode = "live"

    def draft(self, findings, language, feedback):
        raise RuntimeError("boom")


def test_raising_drafter_counts_as_failed_attempts():
    resp = draft_message(DraftRequest(findings=[_finding()], language="en"), RaisingDrafter())
    assert resp.source == "template" and resp.attempts == 2


def _message(text, stop_reason="end_turn"):
    return {
        "id": "msg_1", "type": "message", "role": "assistant", "model": "claude-sonnet-5-5",
        "content": [{"type": "text", "text": text}],
        "stop_reason": stop_reason, "stop_sequence": None,
        "usage": {"input_tokens": 11, "output_tokens": 7},
    }


def _claude(responses, seen=None):
    queue = list(responses)

    def handler(request: httpx2.Request) -> httpx2.Response:
        if seen is not None:
            seen.append((request.headers, json.loads(request.content)))
        return httpx2.Response(200, json=queue.pop(0))

    client = anthropic.Anthropic(
        api_key="test", max_retries=0, http_client=httpx2.Client(transport=httpx2.MockTransport(handler))
    )
    return ClaudeDrafter(client)


def test_claude_drafter_request_shape():
    seen = []
    d = _claude([_message(_draft().model_dump_json())], seen)
    r = d.draft([_finding()], "en", None)
    assert r.error is None and r.draft is not None and r.input_tokens == 11
    headers, body = seen[0]
    assert body["model"] == "claude-sonnet-5-5"
    assert body["fallbacks"] == "default"
    assert "server-side-fallback-2026-07-01" in headers["anthropic-beta"]
    assert body["output_config"]["format"]["type"] == "json_schema"


def test_claude_refusal_is_a_failed_attempt():
    d = _claude([_message("I can't help with that.", "refusal")] * 2)
    r = d.draft([_finding()], "en", None)
    assert r.draft is None and r.error == "refused"
    resp = draft_message(DraftRequest(findings=[_finding()], language="en"), d)
    assert resp.source == "template" and resp.attempts == 2


def test_claude_max_tokens_non_json_is_a_failed_attempt():
    d = _claude([_message('{"subject": "Tooth 3', "max_tokens")] * 2)
    assert d.draft([_finding()], "en", None).error == "max_tokens"
    resp = draft_message(DraftRequest(findings=[_finding()], language="en"), d)
    assert resp.source == "template" and resp.attempts == 2


def test_claude_non_json_body_is_a_failed_attempt():
    d = _claude([_message("not json"), _message(_draft().model_dump_json())])
    resp = draft_message(DraftRequest(findings=[_finding()], language="en"), d)
    assert resp.source == "llm" and resp.attempts == 2 and resp.input_tokens == 22


# --- plain wording in the mock draft ---

def _conflict(detail="structured material 'lithium_disilicate' differs from notes 'zirconia'"):
    return FindingContext(
        id="rx1", type="rx_conflict", tooth_fdi=36, material=None, detail=detail
    )


def _mock_body(findings):
    return MockDrafter().draft(findings, "en", None).draft.body


def test_mock_rx_conflict_is_plain_language():
    body = _mock_body([_finding(), _conflict()])
    assert "_" not in body and "'" not in body and "structured" not in body
    assert "lithium disilicate (e.max)" in body and "zirconia" in body
    assert "this material needs" not in body
    for sentence in re.split(r"(?<=[.?!]) ", body):
        assert sentence[0].isupper() or sentence[0].isdigit(), sentence


def test_mock_unresolved_material_makes_no_single_threshold_claim():
    body = _mock_body([_finding(), _conflict()])
    assert "needs at least" not in body
    assert "0.60 mm" in body


def test_mock_resolved_material_still_states_threshold():
    body = _mock_body([_finding()])
    assert "zirconia needs at least 1.0 mm" in body


def test_mock_conflict_uses_structured_candidates_when_given():
    f = _conflict(detail=None).model_copy(update={"candidate_materials": ["pfm", "full_metal"]})
    body = _mock_body([f])
    assert "PFM" in body and "full-metal" in body


def test_mock_conflict_from_free_text_detail():
    body = _mock_body([_conflict("The prescription lists e.max but the notes say zirc")])
    assert "lithium disilicate (e.max)" in body and "zirconia" in body


def test_mock_option_count_wording():
    req = [_finding()]
    res = MockDrafter().draft(req, "en", None).draft
    assert len(res.options) == 3 and "Three ways forward" in res.body
    assert "Two ways forward" not in res.body


def test_ways_forward_wording_follows_count():
    assert _ways_forward(2) == "Two ways forward are below."
    assert _ways_forward(3) == "Three ways forward are below."
    assert _ways_forward(1) == "One way forward is below."
    assert _ways_forward(5) == "Your options are below."


def test_mock_tooth_conflict_has_own_sentence_and_keeps_threshold():
    tooth = FindingContext(
        id="rx2", type="rx_conflict", tooth_fdi=35, detail="Rx tooth 36 differs from case tooth 35"
    )
    body = _mock_body([_finding(), tooth])
    assert "The tooth number on the form (36) differs from the case (35)" in body
    assert "material you want" not in body
    assert "zirconia needs at least 1.0 mm" in body


def test_mock_conflict_without_material_or_tooth_is_generic():
    body = _mock_body([_conflict(None)])
    assert "disagree on a detail" in body


def test_mock_missing_and_low_confidence_use_fixed_sentences():
    def f(t, d):
        return FindingContext(id="x", type=t, tooth_fdi=36, detail=d)

    assert "does not say the shade, so please confirm it" in _mock_body([f("rx_missing", "shade not found")])
    assert "leaves out a detail" in _mock_body([f("rx_missing", None)])
    low = _mock_body([f("rx_low_confidence", "material 'zirc_x' read from notes with confidence 0.50")])
    assert "could not read the material on the prescription clearly" in low
    assert "_" not in low and "'" not in low and "0.50" not in low
    assert "could not read part of" in _mock_body([f("rx_low_confidence", "extraction failed: Boom")])
    assert "Boom" not in _mock_body([f("rx_low_confidence", "extraction failed: Boom")])


def test_plain_detail_strips_ids_and_quotes():
    from engine.messages.drafter import _plain_detail

    out = _plain_detail("structured material 'lithium_disilicate' and \"full_metal\" odd_thing")
    assert "_" not in out and "'" not in out and '"' not in out
    assert "lithium disilicate (e.max)" in out


def test_two_option_draft_says_two_ways_forward():
    class TwoOptions:
        mode = "mock"

        def draft(self, findings, language, feedback):
            d = MockDrafter().draft(findings, language, feedback).draft
            d.options = d.options[:2]
            d.body = d.body.replace("Three ways forward are below.", _ways_forward(2))
            return DrafterResult(d, "mock", None, None, None)

    resp = draft_message(DraftRequest(findings=[_finding()], language="en"), TwoOptions())
    assert resp.source == "llm" and len(resp.draft.options) == 2
    assert "Two ways forward are below." in resp.draft.body


def test_template_uses_shared_material_names():
    values = TemplateValues(
        tooth_fdi=14, measured_mm=0.6, threshold_mm=1.5, material="lithium_disilicate"
    )
    msg = render_template("clearance-below-threshold", 1, "en", values, "f1")
    assert "lithium disilicate (e.max)" in msg.body


def test_mock_draft_after_a_technician_confirm_does_not_ask_about_the_material():
    # What the API sends once a technician confirmed lithium disilicate: the
    # clearance finding at that material's threshold, the conflict left out.
    f = _finding().model_copy(update={"material": "lithium_disilicate", "threshold_mm": 1.5})
    body = _mock_body([f])
    assert "lithium disilicate (e.max) needs at least 1.5 mm" in body
    assert "which material" not in body and "confirm" not in body.lower()


# --- option labels are fixed by key ---

PINNED = {"rescan": "Rescan now", "proceed": "Proceed as is", "call_me": "Call me"}


def _labels(draft):
    return {o.key: o.label for o in draft.options}


def test_option_labels_map():
    assert OPTION_LABELS == PINNED


def test_template_and_fallback_use_the_option_labels():
    values = TemplateValues(tooth_fdi=36, measured_mm=0.6004, threshold_mm=1.0, material="zirconia")
    assert _labels(render_template("clearance-below-threshold", 1, "en", values, "f1")) == PINNED
    assert _labels(fallback_draft([_finding()])) == PINNED


def test_mock_draft_uses_the_option_labels():
    assert _labels(MockDrafter().draft([_finding()], "en", None).draft) == PINNED


def test_claude_draft_labels_are_replaced_by_the_option_labels():
    written = _draft()
    for o, label in zip(written.options, ["Rescan please", "Go ahead", "Ring me"]):
        o.label = label
    r = _claude([_message(written.model_dump_json())]).draft([_finding()], "en", None)
    assert _labels(r.draft) == PINNED
    assert [o.consequence for o in r.draft.options] == [o.consequence for o in written.options]


def test_guardrail_sees_the_pinned_labels():
    # A model label with a forbidden word is replaced before the check runs.
    written = _draft()
    written.options[0].label = "Fix your mistake"
    d = _claude([_message(written.model_dump_json())])
    resp = draft_message(DraftRequest(findings=[_finding()], language="en"), d)
    assert resp.source == "llm" and resp.attempts == 1 and resp.guardrail.passed
    assert _labels(resp.draft) == PINNED


def test_template_proceed_consequence_limits_the_guarantee_to_clearance():
    values = TemplateValues(tooth_fdi=36, measured_mm=0.6004, threshold_mm=1.0, material="zirconia")
    msg = render_template("clearance-below-threshold", 1, "en", values, "f1")
    proceed = next(o for o in msg.options if o.key == "proceed")
    assert proceed.consequence == (
        "We start the design now. The occlusal clearance guarantee won't apply to tooth 36."
    )


def test_fallback_and_mock_drafter_share_the_proceed_wording():
    f = _finding()
    fb = next(o for o in fallback_draft([f]).options if o.key == "proceed")
    mock = MockDrafter().draft([f], "en", None).draft
    mp = next(o for o in mock.options if o.key == "proceed")
    assert mp.consequence == fb.consequence
    assert "tooth 36" in mp.consequence and "guarantee" in mp.consequence


def test_mock_proceed_names_every_tooth():
    g = FindingContext(
        id="f2", type="clearance", tooth_fdi=46, measured_mm=0.5, threshold_mm=1.0,
        material="zirconia",
    )
    mock = MockDrafter().draft([_finding(), g], "en", None).draft
    mp = next(o for o in mock.options if o.key == "proceed")
    assert "36" in mp.consequence and "46" in mp.consequence


def test_draft_prompt_limits_the_guarantee_to_occlusal_clearance():
    from engine.messages.drafter import DRAFT_SYSTEM_PROMPT

    low = DRAFT_SYSTEM_PROMPT.lower()
    assert "occlusal clearance guarantee won't apply to that tooth" in low
    assert "never describe the guarantee as covering the whole fit" in low
    assert "fit guarantee" not in low


def test_guardrail_rejects_fit_guarantee_wording():
    r = check_message(_draft(proceed="Not covered by the fit guarantee."), [_finding()])
    assert not r.passed and r.violations == ["forbidden_phrase:fit guarantee"]
    r = check_message(_draft(body="Our Fit Guarantee ends. 0.60 mm"), [_finding()])
    assert "forbidden_phrase:fit guarantee" in r.violations


def test_guardrail_still_needs_guarantee_on_proceed_with_new_wording():
    assert check_message(_draft(), [_finding()]).passed


def test_guardrail_rejects_fit_guarantee_variants():
    for word in ("fit guarantees", "fit guaranteed", "Fit Guarantee"):
        r = check_message(_draft(proceed=f"Not covered by the {word}."), [_finding()])
        assert r.violations == ["forbidden_phrase:fit guarantee"], word
    ok = check_message(_draft(proceed="The FirstFit guarantee won't apply."), [_finding()])
    assert ok.passed


def test_draft_prompt_names_the_form_and_the_notes_and_promises_no_wait():
    from engine.messages.drafter import DRAFT_SYSTEM_PROMPT

    low = DRAFT_SYSTEM_PROMPT.lower()
    assert 'the form' in low and 'the notes' in low
    assert 'never say "structured field"' in low
    assert "starts with the current scan" in low
    assert "never say the lab waits" in low
    # A rescan does not start with the current scan, so the prompt must not say it always does.
    assert "either way" not in low


def test_guardrail_rejects_structured_field_wording():
    for word in ("structured field", "structured fields", "Structured Field"):
        r = check_message(_draft(body=f"The {word} lists zirconia. 0.60 mm"), [_finding()])
        assert r.violations == ["forbidden_phrase:structured field"], word
    assert check_message(_draft(body="The form says zirconia. 0.60 mm"), [_finding()]).passed


def test_mock_conflict_from_plain_issue_text():
    f = _conflict("The form says lithium disilicate (e.max) but the notes say zirconia.")
    body = _mock_body([f])
    assert "The form says lithium disilicate (e.max) but the notes say zirconia" in body
    assert "structured" not in body


def test_mock_tooth_conflict_from_plain_issue_text():
    tooth = FindingContext(
        id="rx2", type="rx_conflict", tooth_fdi=35,
        detail="The prescription says tooth 36 but the case is for tooth 35.",
    )
    assert "The tooth number on the form (36) differs from the case (35)" in _mock_body([tooth])


def test_draft_wording_never_promises_to_wait_or_says_structured():
    drafts = [
        MockDrafter().draft([_finding(), _conflict()], "en", None).draft,
        fallback_draft([_finding(), _conflict()]),
    ]
    for d in drafts:
        text = " ".join([d.subject, d.body] + [o.consequence for o in d.options]).lower()
        assert "structured" not in text
        for bad in ("once the material is confirmed", "until you", "once you confirm", "wait"):
            assert bad not in text, bad


def test_mock_reads_the_tooth_from_plain_issue_text():
    def f(t, d):
        return FindingContext(id="x", type=t, tooth_fdi=36, detail=d)

    missing = _mock_body([f("rx_missing", "No tooth number was found on the form or in the notes.")])
    assert "does not say the tooth number, so please confirm it" in missing
    unclear = _mock_body([f("rx_low_confidence", "The tooth in the notes is unclear.")])
    assert "could not read the tooth number on the prescription clearly" in unclear
    conflict = _mock_body([f("rx_conflict", "The form and the notes disagree on the tooth.")])
    assert "The tooth number on the form differs from the case" in conflict


def test_guardrail_rejects_proceed_saying_the_guarantee_still_applies():
    r = check_message(_draft(proceed="Our clearance guarantee still applies."), [_finding()])
    assert r.violations == ["proceed_consequence_missing_guarantee"]


def test_guardrail_rejects_proceed_saying_both_ways():
    proceed = "The clearance guarantee won't apply to the margin. The clearance guarantee covers tooth 36."
    r = check_message(_draft(proceed=proceed), [_finding()])
    assert r.violations == ["proceed_consequence_claims_guarantee"]


def test_guardrail_accepts_the_ways_of_saying_the_guarantee_does_not_apply():
    for proceed in (
        "The occlusal clearance guarantee won't apply to tooth 36.",
        "Our occlusal clearance guarantee will not apply to tooth 36.",
        "The clearance guarantee does not cover tooth 36.",
        "The clearance guarantee no longer applies to tooth 36.",
        "Tooth 36 is not covered by the clearance guarantee.",
    ):
        assert check_message(_draft(proceed=proceed), [_finding()]).passed, proceed


def test_guardrail_rejects_duplicate_option_keys():
    r = check_message(_draft(keys=("rescan", "proceed", "proceed")), [_finding()])
    assert r.violations == ["duplicate_option:proceed"]


def test_guardrail_rejects_a_millimetre_value_not_in_the_findings():
    r = check_message(_draft(body="The scan shows 0.60 mm; aim for 2.0 mm."), [_finding()])
    assert r.violations == ["unknown_mm_value:2.0 mm"]
    r = check_message(_draft(subject="Tooth 36: 0.55 mm"), [_finding()])
    assert r.violations == ["unknown_mm_value:0.55 mm"]
    proceed = "The clearance guarantee won't apply below 1.2 mm."
    r = check_message(_draft(proceed=proceed), [_finding()])
    assert r.violations == ["unknown_mm_value:1.2 mm"]
    # Neither 0.6004 nor 1.5 is "1 mm": a whole number stands only for a whole value.
    f = _finding().model_copy(update={"threshold_mm": 1.5})
    r = check_message(_draft(body="The scan shows 0.60 mm, about 1 mm."), [f])
    assert r.violations == ["unknown_mm_value:1 mm"]


def test_guardrail_accepts_measured_and_threshold_values_at_any_stated_precision():
    body = "The scan shows 0.60 mm (0.6 mm) and zirconia needs at least 1.0 mm, or 1.00 mm, or 1 mm."
    assert check_message(_draft(body=body, subject="Below 1.0 mm"), [_finding()]).passed


def test_guardrail_accepts_a_negative_measurement_as_its_size():
    f = _finding(-0.20)
    assert check_message(_draft(body="Clearance is -0.20 mm, an overlap of 0.20 mm."), [f]).passed
    assert not check_message(_draft(body="Clearance is -0.20 mm, an overlap of 0.30 mm."), [f]).passed


def test_draft_falls_back_to_a_template_that_reports_its_own_guardrail_result(monkeypatch):
    import engine.messages.drafter as drafter_mod

    bad = _draft(body="This is a mistake.")
    monkeypatch.setattr(drafter_mod, "fallback_draft", lambda findings: bad)
    resp = draft_message(DraftRequest(findings=[_finding()], language="en"), FailingDrafter())
    assert resp.source == "template"
    assert resp.draft == bad
    assert not resp.guardrail.passed


def _status_drafter(status, seen):
    def handler(request):
        seen.append(1)
        return httpx2.Response(status, json={"type": "error", "error": {"type": "x", "message": "x"}})

    client = anthropic.Anthropic(
        api_key="test", max_retries=0, http_client=httpx2.Client(transport=httpx2.MockTransport(handler))
    )
    return ClaudeDrafter(client)


def test_draft_does_not_retry_a_request_that_cannot_succeed():
    for status in (400, 401, 403, 404):
        seen: list[int] = []
        resp = draft_message(DraftRequest(findings=[_finding()], language="en"), _status_drafter(status, seen))
        assert len(seen) == 1 and resp.attempts == 1 and resp.source == "template", status


def test_draft_retries_once_on_server_error():
    seen: list[int] = []
    resp = draft_message(DraftRequest(findings=[_finding()], language="en"), _status_drafter(503, seen))
    assert len(seen) == 2 and resp.attempts == 2 and resp.source == "template"


def test_draft_failures_and_fallback_are_logged_without_message_text(caplog):
    caplog.set_level("WARNING", logger="engine.messages.drafter")
    draft_message(DraftRequest(findings=[_finding()], language="en"), _status_drafter(500, []))
    assert "InternalServerError" in caplog.text and "500" in caplog.text
    assert "template" in caplog.text
    caplog.clear()
    draft_message(DraftRequest(findings=[_finding()], language="en"), FailingDrafter())
    assert "forbidden_phrase" in caplog.text
    assert "mistake" not in caplog.text
    caplog.clear()
    draft_message(DraftRequest(findings=[_finding()], language="en"), RaisingDrafter())
    assert "RuntimeError" in caplog.text and "boom" not in caplog.text
