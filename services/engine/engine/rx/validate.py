"""Evidence-span validation of LLM output against the original notes."""

import re
from typing import Literal

from pydantic import BaseModel

from engine.rx.schema import RxLlmOutput
from engine.rx.vocab import normalize_material

# Every permanent tooth in FDI notation, quadrant by quadrant: 11-18, 21-28, 31-38, 41-48.
FDI_TEETH: tuple[int, ...] = tuple(q * 10 + n for q in (1, 2, 3, 4) for n in range(1, 9))
VALID_FDI = frozenset(str(t) for t in FDI_TEETH)


class FdiTeeth(BaseModel):
    """Every tooth number the lab takes, so the set is in the OpenAPI document too."""

    teeth: list[Literal[FDI_TEETH]]  # type: ignore[valid-type]


_FIELDS = ("fdi", "restoration_type", "material", "shade")


def _span_supports(name: str, value: str, span: str) -> bool:
    """Whether the evidence span itself says the value, not just sits in the notes."""
    if name == "material" and value != "other":
        # The span must name this material and no other, through the vocabulary.
        return normalize_material(span) == value
    if name == "fdi":
        # The tooth number as its own number: "36", "#36", "tooth 36", not "136".
        return re.search(rf"(?<!\d){re.escape(value)}(?!\d)", span) is not None
    return True


def validate_llm_output(out: RxLlmOutput, notes: str) -> tuple[RxLlmOutput, list[str]]:
    fixed = out.model_copy(deep=True)
    dropped: list[str] = []
    for i, unit in enumerate(fixed.units):
        for name in _FIELDS:
            field = getattr(unit, name)
            span = field.evidence_span
            bad = False
            if field.value is not None and not span:
                bad = True
            elif span is not None and span not in notes:
                bad = True
            elif name == "fdi" and field.value is not None and field.value not in VALID_FDI:
                bad = True
            elif field.value is not None and not _span_supports(name, field.value, span):
                bad = True
            if bad:
                field.value = None
                field.evidence_span = None
                field.confidence = 0.0
                dropped.append(f"units[{i}].{name}")
    return fixed, dropped
