"""Pydantic models for Rx extraction (also the LLM output schema)."""

from typing import Literal

from pydantic import BaseModel, Field

from engine.rx.vocab import Material, MaterialMention


class StrField(BaseModel):
    value: str | None
    evidence_span: str | None
    confidence: float = Field(ge=0, le=1)


class MaterialField(BaseModel):
    value: Material | None
    evidence_span: str | None
    confidence: float = Field(ge=0, le=1)


class ExtractedUnit(BaseModel):
    fdi: StrField
    restoration_type: StrField
    material: MaterialField
    shade: StrField


class RxLlmOutput(BaseModel):
    units: list[ExtractedUnit]


class StructuredRx(BaseModel):
    fdi: int | None = None
    restoration_type: str | None = None
    material: str | None = None
    shade: str | None = None


class RxExtractRequest(BaseModel):
    structured: StructuredRx
    notes: str = Field(max_length=4000)
    case_tooth_fdi: int


class MergedField(BaseModel):
    value: str | None
    source: Literal["structured", "llm", "none"]
    evidence_span: str | None
    confidence: float | None


class RxIssue(BaseModel):
    type: Literal["rx_missing", "rx_conflict", "rx_low_confidence"]
    field: Literal["material", "shade", "fdi"]
    detail: str


class MergeResult(BaseModel):
    material: MergedField
    shade: MergedField
    fdi: MergedField
    resolved_material: Material | None
    candidate_materials: list[Material]
    issues: list[RxIssue]


class RxExtractResponse(BaseModel):
    status: Literal["done", "failed"]
    mode: Literal["mock", "live"]
    model: str | None
    llm_output: RxLlmOutput | None
    dropped_fields: list[str]
    merge: MergeResult
    latency_ms: int
    input_tokens: int | None
    output_tokens: int | None
    attempts: int
    error: str | None
    material_mentions: list[MaterialMention] = Field(
        description="Every term in the notes that names a material, from the material vocabulary"
    )
