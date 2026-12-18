"""Request and response models for decision messages."""

from typing import Literal

from pydantic import BaseModel

OptionKey = Literal["rescan", "proceed", "call_me"]


class DecisionOption(BaseModel):
    key: OptionKey
    label: str
    consequence: str


class DecisionDraft(BaseModel):
    subject: str
    body: str
    options: list[DecisionOption]
    cited_findings: list[str]


class FindingContext(BaseModel):
    id: str
    type: Literal["clearance", "rx_missing", "rx_conflict", "rx_low_confidence"]
    tooth_fdi: int
    measured_mm: float | None = None
    threshold_mm: float | None = None
    material: str | None = None
    detail: str | None = None
    # For a material conflict: the materials in dispute, form first, then notes.
    candidate_materials: list[str] | None = None


class GuardrailResult(BaseModel):
    passed: bool
    violations: list[str]


class TemplateValues(BaseModel):
    tooth_fdi: int
    measured_mm: float
    threshold_mm: float
    material: str


class RenderRequest(BaseModel):
    template_id: str
    version: int
    language: Literal["en"]
    values: TemplateValues
    finding_id: str


class RenderResponse(BaseModel):
    message: DecisionDraft
    guardrail: GuardrailResult


class DraftRequest(BaseModel):
    findings: list[FindingContext]
    language: Literal["en"]


class DraftResponse(BaseModel):
    draft: DecisionDraft
    source: Literal["llm", "template"]
    guardrail: GuardrailResult
    attempts: int
    mode: Literal["mock", "live"]
    model: str | None
    latency_ms: int
    input_tokens: int | None
    output_tokens: int | None


class CheckRequest(BaseModel):
    message: DecisionDraft
    findings: list[FindingContext]
