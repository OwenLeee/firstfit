"""Evidence-span validation of LLM output against the original notes."""

from engine.rx.schema import RxLlmOutput

VALID_FDI = frozenset(
    str(q * 10 + n) for q in (1, 2, 3, 4) for n in range(1, 9)
)
_FIELDS = ("fdi", "restoration_type", "material", "shade")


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
            if bad:
                field.value = None
                field.evidence_span = None
                field.confidence = 0.0
                dropped.append(f"units[{i}].{name}")
    return fixed, dropped
