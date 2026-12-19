"""Deterministic merge of structured Rx fields and LLM-extracted fields."""

from engine.rx.schema import (
    ExtractedUnit,
    MergedField,
    MergeResult,
    RxIssue,
    RxLlmOutput,
    StructuredRx,
)
from engine.rx.vocab import Material, find_material_mentions, normalize_material

CONFIDENCE_MIN = 0.8


def _pick_unit(llm: RxLlmOutput | None, case_tooth_fdi: int) -> ExtractedUnit | None:
    if llm is None:
        return None
    for u in llm.units:
        if u.fdi.value == str(case_tooth_fdi):
            return u
    if len(llm.units) == 1:
        return llm.units[0]
    return None


def _merge_field(
    name: str,
    s_val: str | None,
    llm_field,
    same,
    is_other=lambda v: False,
) -> tuple[MergedField, str | None, RxIssue | None, list[str]]:
    """Returns (merged, resolved value, issue, candidates)."""
    l_val = llm_field.value if llm_field is not None else None
    l_conf = llm_field.confidence if llm_field is not None else None
    l_span = llm_field.evidence_span if llm_field is not None else None

    if s_val is not None and l_val is not None:
        if same(s_val, l_val):
            if is_other(s_val):
                return (
                    MergedField(value=s_val, source="structured", evidence_span=None, confidence=None),
                    None,
                    RxIssue(type="rx_low_confidence", field=name, detail=f"{name} is not a recognised value"),
                    [],
                )
            return (
                MergedField(value=s_val, source="structured", evidence_span=None, confidence=None),
                s_val,
                None,
                [s_val],
            )
        return (
            MergedField(value=None, source="none", evidence_span=None, confidence=None),
            None,
            RxIssue(
                type="rx_conflict",
                field=name,
                detail=f"structured {name} {s_val!r} differs from notes {l_val!r}",
            ),
            [v for v in (s_val, l_val) if not is_other(v)],
        )
    if s_val is not None:
        merged = MergedField(value=s_val, source="structured", evidence_span=None, confidence=None)
        if is_other(s_val):
            return (
                merged,
                None,
                RxIssue(type="rx_low_confidence", field=name, detail=f"{name} is not a recognised value"),
                [],
            )
        return merged, s_val, None, [s_val]
    if l_val is not None:
        merged = MergedField(value=l_val, source="llm", evidence_span=l_span, confidence=l_conf)
        if l_conf is not None and l_conf >= CONFIDENCE_MIN and not is_other(l_val):
            return merged, l_val, None, [l_val]
        return (
            merged,
            None,
            RxIssue(
                type="rx_low_confidence",
                field=name,
                detail=f"{name} {l_val!r} read from notes with confidence {l_conf:.2f}",
            ),
            [] if is_other(l_val) else [l_val],
        )
    return (
        MergedField(value=None, source="none", evidence_span=None, confidence=None),
        None,
        RxIssue(type="rx_missing", field=name, detail=f"{name} not found"),
        [],
    )


def merge_rx(
    structured: StructuredRx,
    llm: RxLlmOutput | None,
    case_tooth_fdi: int,
    *,
    notes: str = "",
) -> MergeResult:
    """notes: the text the LLM fields were read from."""
    unit = _pick_unit(llm, case_tooth_fdi)
    issues: list[RxIssue] = []

    s_mat = normalize_material(structured.material)
    mat, resolved, issue, cands = _merge_field(
        "material",
        s_mat,
        unit.material if unit else None,
        lambda a, b: a == b,
        lambda v: v == "other",
    )
    named = sorted({m for m, _ in find_material_mentions(notes)})
    if mat.source == "llm" and resolved is not None and len(named) > 1:
        # Which of several named materials belongs to this tooth is the technician's call.
        resolved = None
        issue = RxIssue(
            type="rx_low_confidence",
            field="material",
            detail=f"notes name more than one material ({', '.join(named)})",
        )
    if issue:
        issues.append(issue)

    s_shade = structured.shade.strip() if structured.shade and structured.shade.strip() else None
    shade, _, issue, _ = _merge_field(
        "shade",
        s_shade,
        unit.shade if unit else None,
        lambda a, b: a.strip().casefold() == b.strip().casefold(),
    )
    if issue:
        issues.append(issue)

    s_fdi = str(structured.fdi) if structured.fdi is not None else None
    fdi, resolved_fdi, issue, _ = _merge_field(
        "fdi",
        s_fdi,
        unit.fdi if unit else None,
        lambda a, b: a == b,
    )
    if issue:
        issues.append(issue)
    if resolved_fdi is not None and resolved_fdi != str(case_tooth_fdi):
        issues.append(
            RxIssue(
                type="rx_conflict",
                field="fdi",
                detail=f"Rx tooth {resolved_fdi} differs from case tooth {case_tooth_fdi}",
            )
        )

    candidates: list[Material] = []
    for c in cands:
        if c != "other" and c not in candidates:
            candidates.append(c)  # type: ignore[arg-type]
    return MergeResult(
        material=mat,
        shade=shade,
        fdi=fdi,
        resolved_material=resolved,  # type: ignore[arg-type]
        candidate_materials=candidates,
        issues=issues,
    )
