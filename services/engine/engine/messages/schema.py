"""Request and response models for decision messages."""

from typing import Literal

from pydantic import BaseModel, create_model

OptionKey = Literal["rescan", "proceed", "call_me"]

# The label a dentist sees on each option. Fixed by key in every message: the
# template, both drafters and the technician's edits keep these labels.
OPTION_LABELS: dict[str, str] = {
    "rescan": "Rescan now",
    "proceed": "Proceed as is",
    "call_me": "Call me",
}

# Each field is fixed to its label, so the labels are in the OpenAPI document too.
OptionLabels: type[BaseModel] = create_model(
    "OptionLabels",
    **{k: (Literal[label], ...) for k, label in OPTION_LABELS.items()},  # type: ignore[call-overload, valid-type]
)


class DecisionOption(BaseModel):
    key: OptionKey
    label: str
    consequence: str


class DecisionDraft(BaseModel):
    subject: str
    body: str
    options: list[DecisionOption]
    cited_findings: list[str]


def pin_option_labels(draft: DecisionDraft) -> DecisionDraft:
    """The draft with each option's label set from OPTION_LABELS by its key."""
    for option in draft.options:
        option.label = OPTION_LABELS[option.key]
    return draft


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
