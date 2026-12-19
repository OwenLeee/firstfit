"""Message drafters (deterministic mock, Claude) and the draft-check-retry loop."""

import json
import logging
import re
import time
from dataclasses import dataclass
from typing import Literal, Protocol

import anthropic
from anthropic.lib._parse._transform import transformed_json_schema
from pydantic import TypeAdapter, ValidationError

from engine.ai import DRAFT_MODEL, ai_mode, anthropic_client
from engine.messages.guardrail import check_message, cite
from engine.messages.schema import (
    OPTION_LABELS,
    DecisionDraft,
    DecisionOption,
    DraftRequest,
    DraftResponse,
    FindingContext,
    pin_option_labels,
)
from engine.messages.templates import fallback_draft, proceed_consequence
from engine.rx.vocab import MATERIAL_DISPLAY_NAMES, display_material, find_material_mentions

logger = logging.getLogger(__name__)

# Status errors a second identical request cannot fix.
NO_RETRY_STATUS = frozenset({400, 401, 403, 404})

DRAFT_SYSTEM_PROMPT = (
    "You write a short message to a dentist on behalf of a dental lab, about a scan the lab "
    "has checked before starting work.\n"
    "- Offer two clear options, rescan and proceed, plus a \"call me\" option.\n"
    "- Quote every measured value exactly as 0.00 mm (two decimals), for example 0.60 mm.\n"
    "- Give no millimetre value other than the measured values and thresholds in the findings.\n"
    "- Say plainly that proceeding means the lab's occlusal clearance guarantee won't apply to "
    "that tooth. Never describe the guarantee as covering the whole fit.\n"
    "- Proceeding means the lab starts with the current scan. Never say the lab waits for, or "
    "holds work until, the dentist confirms anything; the lab can confirm a prescription detail "
    "later. If a prescription detail is unclear, you may ask which one the dentist wants, but "
    "don't make the rescan or proceed choice depend on the answer.\n"
    "- Call the dentist's prescription form \"the form\" and the free-text notes \"the notes\". "
    "Never say \"structured field\".\n"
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
    # False when another attempt with the same request cannot succeed.
    retryable: bool = True


class Drafter(Protocol):
    mode: Literal["mock", "live"]

    def draft(
        self, findings: list[FindingContext], language: str, feedback: list[str] | None
    ) -> DrafterResult: ...


_WAYS = {1: "One way forward is", 2: "Two ways forward are", 3: "Three ways forward are"}


def _ways_forward(n: int) -> str:
    return f"{_WAYS[n]} below." if n in _WAYS else "Your options are below."


def _join(names: list[str]) -> str:
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


def _candidates(f: FindingContext) -> list[str]:
    """The materials a conflict is about, from the structured field or else the detail text."""
    if f.candidate_materials:
        return list(dict.fromkeys(f.candidate_materials))
    found: list[str] = []
    for material, _ in find_material_mentions((f.detail or "").replace("_", " ")):
        if material not in found:
            found.append(material)
    return found


def _is_material_conflict(f: FindingContext) -> bool:
    return f.type == "rx_conflict" and bool(_candidates(f))


def _material_unresolved(findings: list[FindingContext]) -> bool:
    return any(_is_material_conflict(f) for f in findings)


_TOOTH_CONFLICT = re.compile(
    r"(?:Rx tooth (\d+) differs from case tooth (\d+)"
    r"|prescription says tooth (\d+) but the case is for tooth (\d+))"
)
_FIELD_WORDS = {
    "material": "material",
    "shade": "shade",
    "fdi": "tooth number",
    "tooth": "tooth number",
    "restoration_type": "restoration type",
    "restoration type": "restoration type",
}


def _field_of(f: FindingContext) -> str | None:
    """The plain name of the prescription detail a finding is about."""
    text = (f.detail or "").lower()
    for word, name in _FIELD_WORDS.items():
        if re.search(rf"\b{word}\b", text):
            return name
    return None


def _clearance_sentence(f: FindingContext, material_known: bool = True) -> str:
    need = (
        f" and {display_material(f.material)} needs at least {f.threshold_mm:.1f} mm"
        if material_known and f.material is not None and f.threshold_mm is not None
        else ""
    )
    return (
        f"On tooth {f.tooth_fdi} the scan measures {cite(f.measured_mm)} of space above the "
        f"prep{need}."
    )


def _plain_detail(detail: str) -> str:
    """A finding's detail with material ids spelled the way a dentist would say them."""
    text = detail.strip().replace("'", "").replace('"', "")
    for material, name in MATERIAL_DISPLAY_NAMES.items():
        text = re.sub(rf"\b{material}\b", name, text)
    return text.replace("_", " ")


def _rx_sentence(f: FindingContext) -> str:
    if f.type == "rx_conflict":
        names = [display_material(m) for m in _candidates(f)]
        if len(names) == 2:
            return (
                f"The form says {names[0]} but the notes say {names[1]}, so please tell us "
                "which material you want."
            )
        if names:
            return (
                f"The form and the notes disagree about the material ({_join(names)}), so "
                "please tell us which one you want."
            )
        tooth = _TOOTH_CONFLICT.search(f.detail or "")
        if tooth:
            return (
                f"The tooth number on the form ({tooth.group(1) or tooth.group(3)}) differs from "
                f"the case ({tooth.group(2) or tooth.group(4)}), so please confirm the tooth."
            )
        if _field_of(f) == "tooth number":
            return "The tooth number on the form differs from the case, so please confirm the tooth."
        return "The form and the notes disagree on a detail, so please confirm it."
    field = _field_of(f)
    if f.type == "rx_missing":
        if field:
            return f"The prescription does not say the {field}, so please confirm it."
        return "The prescription leaves out a detail, so please confirm it."
    if field:
        return f"We could not read the {field} on the prescription clearly, so please confirm it."
    return "We could not read part of the prescription clearly, so please confirm it."


class MockDrafter:
    mode: Literal["mock", "live"] = "mock"

    def draft(
        self, findings: list[FindingContext], language: str, feedback: list[str] | None
    ) -> DrafterResult:
        known = not _material_unresolved(findings)
        sentences = [
            _clearance_sentence(f, known) if f.measured_mm is not None else _rx_sentence(f)
            for f in findings
        ]
        teeth = ", ".join(str(t) for t in sorted({f.tooth_fdi for f in findings}))
        draft = DecisionDraft(
            subject=f"Tooth {teeth}: a quick decision from the lab",
            body="",
            options=[
                DecisionOption(
                    key="rescan",
                    label=OPTION_LABELS["rescan"],
                    consequence="Your delivery date stays the same if the new scan reaches us "
                    "within 24 hours.",
                ),
                DecisionOption(
                    key="proceed",
                    label=OPTION_LABELS["proceed"],
                    consequence=proceed_consequence(f.tooth_fdi for f in findings),
                ),
                DecisionOption(
                    key="call_me",
                    label=OPTION_LABELS["call_me"],
                    consequence="A technician calls you to talk it through.",
                ),
            ],
            cited_findings=[f.id for f in findings],
        )
        draft.body = (
            " ".join(sentences)
            + f" {_ways_forward(len(draft.options))} If the patient can come back, a rescan "
            "keeps your delivery date. If not, we can go ahead with this scan."
        )
        return DrafterResult(pin_option_labels(draft), "mock", None, None, None)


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
            status = getattr(e, "status_code", None)
            logger.warning("message draft request failed: %s status=%s", type(e).__name__, status)
            return DrafterResult(
                None, self.model, None, None, type(e).__name__, status not in NO_RETRY_STATUS
            )
        in_tok, out_tok = response.usage.input_tokens, response.usage.output_tokens
        if response.stop_reason in ("refusal", "max_tokens"):
            logger.warning("message draft stopped: %s", response.stop_reason)
            error = "refused" if response.stop_reason == "refusal" else "max_tokens"
            return DrafterResult(None, self.model, in_tok, out_tok, error)
        text = "".join(b.text for b in response.content if b.type == "text")
        try:
            draft = DecisionDraft.model_validate_json(text)
        except ValidationError as e:
            logger.warning("message draft was not valid: %s", type(e).__name__)
            return DrafterResult(None, self.model, in_tok, out_tok, type(e).__name__)
        # The model writes the subject, body and consequences; the labels are fixed.
        return DrafterResult(pin_option_labels(draft), self.model, in_tok, out_tok, None)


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
            logger.warning("live drafter unavailable: %s", type(e).__name__)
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
        except Exception as e:  # noqa: BLE001 - a broken drafter is a failed attempt
            logger.warning("drafter raised on attempt %d: %s", attempts, type(e).__name__)
            continue
        model = result.model or model
        in_tok = _add(in_tok, result.input_tokens)
        out_tok = _add(out_tok, result.output_tokens)
        if result.draft is None:
            if not result.retryable:
                break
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
        # The rule names only: a violation's detail can quote the draft.
        rules = sorted({v.split(":", 1)[0] for v in feedback})
        logger.warning("draft attempt %d failed the guardrail: %s", attempts, ", ".join(rules))

    logger.warning("message draft fell back to the template after %d attempts", attempts)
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
