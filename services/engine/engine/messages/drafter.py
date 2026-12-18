"""Message drafters (deterministic mock, Claude) and the draft-check-retry loop."""

import json
import time
from dataclasses import dataclass
from typing import Literal, Protocol

import anthropic
from anthropic.lib._parse._transform import transformed_json_schema
from pydantic import TypeAdapter, ValidationError

from engine.ai import DRAFT_MODEL, ai_mode, anthropic_client
from engine.messages.guardrail import check_message, cite
from engine.messages.schema import (
    DecisionDraft,
    DecisionOption,
    DraftRequest,
    DraftResponse,
    FindingContext,
)
from engine.messages.templates import fallback_draft, material_name

DRAFT_SYSTEM_PROMPT = (
    "You write a short message to a dentist on behalf of a dental lab, about a scan the lab "
    "has checked before starting work.\n"
    "- Offer two clear options, rescan and proceed, plus a \"call me\" option.\n"
    "- Quote every measured value exactly as 0.00 mm (two decimals), for example 0.60 mm.\n"
    "- Say plainly what proceeding means for the fit guarantee.\n"
    "- Stay neutral. Never assign blame and never criticise the dentist's work.\n"
    "- Write in English, in a few short sentences.\n"
    "- cited_findings lists the ids of the findings the message covers."
)

# Same schema the SDK's parse() would send, but we validate after checking stop_reason.
_OUTPUT_FORMAT = {
    "type": "json_schema",
    "schema": transformed_json_schema(TypeAdapter(DecisionDraft)),
}

BETAS = ["server-side-fallback-2026-07-01"]


@dataclass
class DrafterResult:
    draft: DecisionDraft | None
    model: str | None
    input_tokens: int | None
    output_tokens: int | None
    error: str | None


class Drafter(Protocol):
    mode: Literal["mock", "live"]

    def draft(
        self, findings: list[FindingContext], language: str, feedback: list[str] | None
    ) -> DrafterResult: ...


def _clearance_sentence(f: FindingContext) -> str:
    need = f" and {material_name(f.material)} needs at least {f.threshold_mm:.1f} mm" if f.threshold_mm is not None else ""
    return (
        f"On tooth {f.tooth_fdi} the scan measures {cite(f.measured_mm)} of space above the "
        f"prep{need}."
    )


def _rx_sentence(f: FindingContext) -> str:
    detail = (f.detail or "").strip().rstrip(".")
    if f.type == "rx_conflict":
        return f"{detail or 'The prescription and the notes disagree'}; please confirm the material."
    if f.type == "rx_missing":
        return f"{detail or 'The prescription leaves out a detail'}; please confirm it."
    return f"{detail or 'We could not read part of the prescription clearly'}; please confirm it."


class MockDrafter:
    mode: Literal["mock", "live"] = "mock"

    def draft(
        self, findings: list[FindingContext], language: str, feedback: list[str] | None
    ) -> DrafterResult:
        sentences = [
            _clearance_sentence(f) if f.measured_mm is not None else _rx_sentence(f)
            for f in findings
        ]
        teeth = ", ".join(str(t) for t in sorted({f.tooth_fdi for f in findings}))
        body = (
            " ".join(sentences)
            + " Two ways forward are below. If the patient can come back, a rescan keeps your "
            "delivery date. If not, we can go ahead with this scan."
        )
        draft = DecisionDraft(
            subject=f"Tooth {teeth}: a quick decision from the lab",
            body=body,
            options=[
                DecisionOption(
                    key="rescan",
                    label="Rescan",
                    consequence="Your delivery date stays the same if the new scan reaches us "
                    "within 24 hours.",
                ),
                DecisionOption(
                    key="proceed",
                    label="Go ahead with this scan",
                    consequence="We start the design now. This area is not covered by the fit "
                    "guarantee.",
                ),
                DecisionOption(
                    key="call_me",
                    label="Call me",
                    consequence="A technician calls you to talk it through.",
                ),
            ],
            cited_findings=[f.id for f in findings],
        )
        return DrafterResult(draft, "mock", None, None, None)


class ClaudeDrafter:
    mode: Literal["mock", "live"] = "live"

    def __init__(self, client: anthropic.Anthropic, model: str = DRAFT_MODEL):
        self.client = client
        self.model = model

    def draft(
        self, findings: list[FindingContext], language: str, feedback: list[str] | None
    ) -> DrafterResult:
        content = "Findings:\n" + json.dumps([f.model_dump() for f in findings], indent=2)
        if feedback:
            content += (
                "\n\nYour previous draft broke these rules, fix them: " + ", ".join(feedback)
            )
        try:
            response = self.client.beta.messages.create(
                model=self.model,
                max_tokens=4096,
                betas=BETAS,
                fallbacks="default",
                output_config={"effort": "medium", "format": _OUTPUT_FORMAT},
                system=DRAFT_SYSTEM_PROMPT,
                messages=[{"role": "user", "content": content}],
            )
        except (
            ValidationError,
            anthropic.APIStatusError,
            anthropic.APIConnectionError,
            anthropic.APITimeoutError,
        ) as e:
            return DrafterResult(None, self.model, None, None, type(e).__name__)
        in_tok, out_tok = response.usage.input_tokens, response.usage.output_tokens
        if response.stop_reason == "refusal":
            return DrafterResult(None, self.model, in_tok, out_tok, "refused")
        if response.stop_reason == "max_tokens":
            return DrafterResult(None, self.model, in_tok, out_tok, "max_tokens")
        text = "".join(b.text for b in response.content if b.type == "text")
        try:
            draft = DecisionDraft.model_validate_json(text)
        except ValidationError as e:
            return DrafterResult(None, self.model, in_tok, out_tok, type(e).__name__)
        return DrafterResult(draft, self.model, in_tok, out_tok, None)


class _UnavailableDrafter:
    """Stands in when the live client cannot be built (e.g. missing credentials)."""

    mode: Literal["mock", "live"] = "live"

    def __init__(self, error: str):
        self.error = error

    def draft(
        self, findings: list[FindingContext], language: str, feedback: list[str] | None
    ) -> DrafterResult:
        return DrafterResult(None, None, None, None, self.error)


def drafter_from_env() -> Drafter:
    if ai_mode() == "live":
        try:
            return ClaudeDrafter(anthropic_client())
        except Exception as e:  # noqa: BLE001
            return _UnavailableDrafter(type(e).__name__)
    return MockDrafter()


def _add(a: int | None, b: int | None) -> int | None:
    return b if a is None else a if b is None else a + b


def draft_message(req: DraftRequest, drafter: Drafter) -> DraftResponse:
    started = time.perf_counter()
    feedback: list[str] | None = None
    attempts = 0
    model: str | None = None
    in_tok: int | None = None
    out_tok: int | None = None

    for _ in range(2):
        attempts += 1
        try:
            result = drafter.draft(req.findings, req.language, feedback)
        except Exception:  # noqa: BLE001 - a broken drafter is a failed attempt
            continue
        model = result.model or model
        in_tok = _add(in_tok, result.input_tokens)
        out_tok = _add(out_tok, result.output_tokens)
        if result.draft is None:
            continue
        guardrail = check_message(result.draft, req.findings)
        if guardrail.passed:
            return DraftResponse(
                draft=result.draft,
                source="llm",
                guardrail=guardrail,
                attempts=attempts,
                mode=drafter.mode,
                model=model,
                latency_ms=int((time.perf_counter() - started) * 1000),
                input_tokens=in_tok,
                output_tokens=out_tok,
            )
        feedback = guardrail.violations

    draft = fallback_draft(req.findings)
    return DraftResponse(
        draft=draft,
        source="template",
        guardrail=check_message(draft, req.findings),
        attempts=attempts,
        mode=drafter.mode,
        model=model,
        latency_ms=int((time.perf_counter() - started) * 1000),
        input_tokens=in_tok,
        output_tokens=out_tok,
    )
