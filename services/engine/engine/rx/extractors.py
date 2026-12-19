"""Rx extractors: a deterministic keyword baseline and a Claude-backed one."""

import logging
import re
from dataclasses import dataclass
from typing import Literal, Protocol

import anthropic
from anthropic.lib._parse._transform import transformed_json_schema
from pydantic import TypeAdapter
from pydantic import ValidationError

from engine.ai import RX_MODEL, ai_mode, anthropic_client
from engine.rx.schema import ExtractedUnit, MaterialField, RxLlmOutput, StrField
from engine.rx.vocab import find_material_mentions, material_glossary

logger = logging.getLogger(__name__)

# Status errors a second identical request cannot fix.
NO_RETRY_STATUS = frozenset({400, 401, 403, 404})

RX_SYSTEM_PROMPT = (
    "You read a dental lab prescription written as free-text notes and extract its fields.\n"
    "- Extract every restoration unit mentioned in the notes.\n"
    "- If the notes give a material, restoration type or shade without a tooth number, "
    "still return one unit for it with fdi null. Return no units only when the notes say "
    "nothing about the restoration.\n"
    "- For each unit give fdi (FDI tooth number), restoration_type, material and shade.\n"
    "- evidence_span must be copied character-for-character from the notes; it must be an "
    "exact substring.\n"
    "- Use null for a value when the notes do not say. Do not guess.\n"
    "- Use \"other\" for a material outside the allowed list.\n"
    "- confidence is your probability, from 0 to 1, that the value is right.\n"
    "Material names, abbreviations and brand names map to the allowed materials as follows:\n"
    + material_glossary()
)


# Same schema the SDK's parse() would send, but we validate after checking stop_reason.
_OUTPUT_FORMAT = {
    "type": "json_schema",
    "schema": transformed_json_schema(TypeAdapter(RxLlmOutput)),
}


@dataclass
class ExtractorResult:
    output: RxLlmOutput | None
    model: str | None
    input_tokens: int | None
    output_tokens: int | None
    attempts: int
    error: str | None


class RxExtractor(Protocol):
    mode: Literal["mock", "live"]

    def extract(self, notes: str) -> ExtractorResult: ...


_FDI_RE = re.compile(r"(?<!\d)#?([1-4][1-8])\b")
_SHADE_RE = re.compile(r"\b([A-D][1-4](?:\.5)?|BL[1-4]|OM[1-3])\b")
_RESTORATION_RE = re.compile(r"\b(crown|bridge|onlay|veneer|FCZ)\b", re.IGNORECASE)
_NEGATION_RE = re.compile(r"\b(no|not|instead)\b|change to|switch to|→|->", re.IGNORECASE)


def _str_field(matches: list[tuple[str, str]]) -> StrField:
    """matches: (value, exact span) in order of appearance; the last mention wins."""
    if not matches:
        return StrField(value=None, evidence_span=None, confidence=0.0)
    value, span = matches[-1]
    conf = 0.9 if len({v for v, _ in matches}) == 1 else 0.5
    return StrField(value=value, evidence_span=span, confidence=conf)


class MockRxExtractor:
    mode: Literal["mock", "live"] = "mock"

    def extract(self, notes: str) -> ExtractorResult:
        fdi = _str_field([(m.group(1), m.group(0)) for m in _FDI_RE.finditer(notes)])
        shade = _str_field([(m.group(1), m.group(0)) for m in _SHADE_RE.finditer(notes)])
        restoration = _str_field(
            [
                ("crown" if m.group(0).upper() == "FCZ" else m.group(0).lower(), m.group(0))
                for m in _RESTORATION_RE.finditer(notes)
            ]
        )
        mentions = find_material_mentions(notes)
        if mentions:
            material_value, span = mentions[-1]
            single = len(mentions) == 1 and not _NEGATION_RE.search(notes)
            material = MaterialField(
                value=material_value, evidence_span=span, confidence=0.9 if single else 0.5
            )
        else:
            material = MaterialField(value=None, evidence_span=None, confidence=0.0)
        unit = ExtractedUnit(fdi=fdi, restoration_type=restoration, material=material, shade=shade)
        return ExtractorResult(RxLlmOutput(units=[unit]), "mock", None, None, 1, None)


class ClaudeRxExtractor:
    mode: Literal["mock", "live"] = "live"

    def __init__(self, client: anthropic.Anthropic, model: str = RX_MODEL):
        self.client = client
        self.model = model

    def extract(self, notes: str) -> ExtractorResult:
        attempts = 0
        error: str | None = None
        in_tok: int | None = None
        out_tok: int | None = None
        for _ in range(2):
            attempts += 1
            try:
                response = self.client.messages.create(
                    model=self.model,
                    max_tokens=4096,
                    output_config={"effort": "low", "format": _OUTPUT_FORMAT},
                    system=RX_SYSTEM_PROMPT,
                    messages=[{"role": "user", "content": notes}],
                )
            except (
                ValidationError,
                anthropic.APIStatusError,
                anthropic.APIConnectionError,
                anthropic.APITimeoutError,
            ) as e:
                error = type(e).__name__
                status = getattr(e, "status_code", None)
                logger.warning(
                    "rx extraction attempt %d failed: %s status=%s", attempts, error, status
                )
                if status in NO_RETRY_STATUS:
                    break
                continue
            in_tok, out_tok = response.usage.input_tokens, response.usage.output_tokens
            if response.stop_reason == "refusal":
                logger.warning("rx extraction attempt %d refused", attempts)
                return ExtractorResult(None, self.model, in_tok, out_tok, attempts, "refused")
            if response.stop_reason == "max_tokens":
                error = "max_tokens"
                logger.warning("rx extraction attempt %d hit max_tokens", attempts)
                continue
            text = "".join(b.text for b in response.content if b.type == "text")
            try:
                output = RxLlmOutput.model_validate_json(text)
            except ValidationError as e:
                error = type(e).__name__
                logger.warning("rx extraction attempt %d returned invalid output: %s", attempts, error)
                continue
            return ExtractorResult(output, self.model, in_tok, out_tok, attempts, None)
        logger.warning("rx extraction gave up after %d attempts: %s", attempts, error)
        return ExtractorResult(None, self.model, in_tok, out_tok, attempts, error)


class _UnavailableExtractor:
    """Stands in when the live client cannot be built (e.g. missing credentials)."""

    mode: Literal["mock", "live"] = "live"

    def __init__(self, error: str):
        self.error = error

    def extract(self, notes: str) -> ExtractorResult:
        return ExtractorResult(None, None, None, None, 0, self.error)


def extractor_from_env() -> RxExtractor:
    if ai_mode() == "live":
        try:
            return ClaudeRxExtractor(anthropic_client())
        except Exception as e:  # noqa: BLE001
            logger.warning("live rx extractor unavailable: %s", type(e).__name__)
            return _UnavailableExtractor(type(e).__name__)
    return MockRxExtractor()
