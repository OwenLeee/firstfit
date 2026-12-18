import json

import anthropic
import httpx2

from engine.messages.drafter import ClaudeDrafter, DrafterResult, draft_message
from engine.messages.guardrail import check_message
from engine.messages.schema import (
    DecisionDraft,
    DecisionOption,
    DraftRequest,
    FindingContext,
    TemplateValues,
)
from engine.messages.templates import fallback_draft, render_template


def _finding(measured=0.6004, fid="f1"):
    return FindingContext(
        id=fid, type="clearance", tooth_fdi=36, measured_mm=measured, threshold_mm=1.0,
        material="zirconia",
    )


def _draft(body="The scan shows 0.60 mm of clearance.", proceed="Not covered by the fit guarantee.",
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

import re  # noqa: E402

from engine.messages.drafter import MockDrafter  # noqa: E402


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
    from engine.messages.drafter import _ways_forward

    assert _ways_forward(2) == "Two ways forward are below."
    assert _ways_forward(3) == "Three ways forward are below."
    assert _ways_forward(1) == "One way forward is below."
    assert _ways_forward(5) == "Your options are below."
