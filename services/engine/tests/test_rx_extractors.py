import json

import anthropic
import httpx2

from engine.rx.extractors import ClaudeRxExtractor, MockRxExtractor

NOTES = "#36 FCZ, A2, keep occl light pls"


def _field(value, span, conf=0.95):
    return {"value": value, "evidence_span": span, "confidence": conf}


def _good_body(conf=0.95):
    return {
        "units": [
            {
                "fdi": _field("36", "#36"),
                "restoration_type": _field("crown", None, 0.5),
                "material": _field("zirconia", "FCZ", conf),
                "shade": _field("A2", "A2"),
            }
        ]
    }


def _message(body, stop_reason="end_turn"):
    return {
        "id": "msg_1",
        "type": "message",
        "role": "assistant",
        "model": "claude-haiku-5-5",
        "content": [{"type": "text", "text": json.dumps(body)}],
        "stop_reason": stop_reason,
        "stop_sequence": None,
        "usage": {"input_tokens": 11, "output_tokens": 7},
    }


def _extractor(responses, seen=None):
    queue = list(responses)

    def handler(request: httpx2.Request) -> httpx2.Response:
        if seen is not None:
            seen.append(json.loads(request.content))
        return httpx2.Response(200, json=queue.pop(0))

    client = anthropic.Anthropic(
        api_key="test", max_retries=0, http_client=httpx2.Client(transport=httpx2.MockTransport(handler))
    )
    return ClaudeRxExtractor(client)


def test_mock_storyline_notes():
    r = MockRxExtractor().extract(NOTES)
    assert r.error is None and r.attempts == 1
    (u,) = r.output.units
    assert u.material.value == "zirconia"
    assert u.material.evidence_span == "FCZ"
    assert u.material.confidence == 0.9
    assert u.shade.value == "A2"
    assert u.fdi.value == "36"
    assert u.restoration_type.value == "crown"


def test_mock_negation_lowers_confidence():
    r = MockRxExtractor().extract("#36 not zirc, e.max instead")
    (u,) = r.output.units
    assert u.material.value == "lithium_disilicate"
    assert u.material.confidence == 0.5


def test_claude_retries_once_on_validation_error():
    bad = _good_body()
    bad["units"][0]["material"]["confidence"] = 1.5
    r = _extractor([_message(bad), _message(_good_body())]).extract(NOTES)
    assert r.attempts == 2
    assert r.error is None
    assert r.output.units[0].material.value == "zirconia"
    assert r.input_tokens == 11 and r.output_tokens == 7


def test_claude_refusal_not_retried():
    r = _extractor([_message({"units": []}, "refusal")]).extract(NOTES)
    assert r.attempts == 1
    assert r.output is None
    assert r.error == "refused"


def test_claude_gives_up_after_two_failures():
    bad = _good_body()
    bad["units"][0]["material"]["confidence"] = 1.5
    r = _extractor([_message(bad), _message(bad)]).extract(NOTES)
    assert r.attempts == 2
    assert r.output is None
    assert r.error == "ValidationError"


def test_claude_max_tokens_counts_as_failure():
    r = _extractor([_message({"units": []}, "max_tokens")] * 2).extract(NOTES)
    assert r.attempts == 2
    assert r.output is None
    assert r.error == "max_tokens"


def test_claude_request_shape():
    seen: list[dict] = []
    _extractor([_message(_good_body())], seen).extract(NOTES)
    assert len(seen) == 1
    body = seen[0]
    assert body["model"] == "claude-haiku-5-5"
    assert body["max_tokens"] == 4096
    assert body["output_config"]["effort"] == "low"
    assert body["output_config"]["format"]["type"] == "json_schema"
    assert body["messages"] == [{"role": "user", "content": NOTES}]


def test_claude_one_request_per_attempt_on_server_error():
    seen: list[int] = []

    def handler(request):
        seen.append(1)
        return httpx2.Response(500, json={"type": "error", "error": {"type": "api_error", "message": "x"}})

    client = anthropic.Anthropic(
        api_key="test", max_retries=0, http_client=httpx2.Client(transport=httpx2.MockTransport(handler))
    )
    r = ClaudeRxExtractor(client).extract(NOTES)
    assert len(seen) == 2
    assert r.attempts == 2 and r.output is None
    assert r.error == "InternalServerError"


def _raw(text, stop):
    m = _message({"units": []}, stop)
    m["content"][0]["text"] = text
    return m


def test_claude_refusal_with_non_json_text_not_retried():
    r = _extractor([_raw("I can't help with that.", "refusal")]).extract(NOTES)
    assert r.attempts == 1 and r.output is None and r.error == "refused"


def test_claude_truncated_body_is_max_tokens():
    r = _extractor([_raw('{"units": [{"fdi": ', "max_tokens")] * 2).extract(NOTES)
    assert r.attempts == 2 and r.output is None and r.error == "max_tokens"


def _status_extractor(status, seen):
    def handler(request):
        seen.append(1)
        return httpx2.Response(status, json={"type": "error", "error": {"type": "x", "message": "x"}})

    client = anthropic.Anthropic(
        api_key="test", max_retries=0, http_client=httpx2.Client(transport=httpx2.MockTransport(handler))
    )
    return ClaudeRxExtractor(client)


def test_claude_does_not_retry_a_request_that_cannot_succeed():
    for status in (400, 401, 403, 404):
        seen: list[int] = []
        r = _status_extractor(status, seen).extract(NOTES)
        assert len(seen) == 1 and r.attempts == 1 and r.output is None, status


def test_claude_retries_once_on_rate_limit():
    seen: list[int] = []
    r = _status_extractor(429, seen).extract(NOTES)
    assert len(seen) == 2 and r.attempts == 2 and r.error == "RateLimitError"


def test_claude_failure_is_logged_without_the_notes(caplog):
    caplog.set_level("WARNING", logger="engine.rx.extractors")
    _status_extractor(500, []).extract(NOTES)
    assert caplog.records
    assert all(r.levelname == "WARNING" for r in caplog.records)
    assert "InternalServerError" in caplog.text and "500" in caplog.text
    assert "FCZ" not in caplog.text and "keep occl" not in caplog.text


def test_unavailable_live_extractor_is_logged(caplog, monkeypatch):
    import engine.rx.extractors as mod

    def broken():
        raise RuntimeError("no credentials")

    monkeypatch.setattr(mod, "ai_mode", lambda: "live")
    monkeypatch.setattr(mod, "anthropic_client", broken)
    caplog.set_level("WARNING", logger="engine.rx.extractors")
    assert mod.extractor_from_env().extract(NOTES).error == "RuntimeError"
    assert "RuntimeError" in caplog.text
