"""Approved message templates and the deterministic fallback draft."""

from collections.abc import Iterable

from engine.messages.guardrail import cite
from engine.rx.vocab import display_material
from engine.messages.schema import (
    OPTION_LABELS,
    DecisionDraft,
    DecisionOption,
    FindingContext,
    TemplateValues,
)

_SUBJECT = "Tooth {tooth_fdi}: occlusal clearance below {threshold_mm:.1f} mm — your choice"
_BODY = (
    "The scan for tooth {tooth_fdi} shows {measured_mm:.2f} mm of occlusal clearance at the "
    "marked point. For {material} we need at least {threshold_mm:.1f} mm. If the patient is "
    "still in the chair, a quick rescan after adjusting the prep keeps the delivery date. "
    "You can also proceed as is."
)


def proceed_consequence(tooth_fdis: Iterable[int]) -> str:
    """What proceeding means: the occlusal clearance guarantee, nothing wider."""
    teeth = sorted(set(tooth_fdis))
    if not teeth:
        where = "this tooth"
    elif len(teeth) == 1:
        where = f"tooth {teeth[0]}"
    else:
        where = "teeth " + ", ".join(str(t) for t in teeth)
    return f"We start the design now. The occlusal clearance guarantee won't apply to {where}."


_RESCAN = DecisionOption(
    key="rescan",
    label=OPTION_LABELS["rescan"],
    consequence="Delivery date unchanged if the rescan arrives within 24 hours.",
)
_CALL_ME = DecisionOption(
    key="call_me", label=OPTION_LABELS["call_me"], consequence="A technician calls you to discuss."
)


class UnknownTemplate(KeyError):
    pass


_TEMPLATES = {("clearance-below-threshold", 1, "en")}


def material_name(material: str | None) -> str:
    if material is None:
        return "this material"
    return display_material(material)


def _proceed(tooth_fdis: Iterable[int]) -> DecisionOption:
    return DecisionOption(
        key="proceed",
        label=OPTION_LABELS["proceed"],
        consequence=proceed_consequence(tooth_fdis),
    )


def render_template(
    template_id: str, version: int, language: str, values: TemplateValues, finding_id: str
) -> DecisionDraft:
    if (template_id, version, language) not in _TEMPLATES:
        raise UnknownTemplate((template_id, version, language))
    fields = {
        "tooth_fdi": values.tooth_fdi,
        "measured_mm": values.measured_mm,
        "threshold_mm": values.threshold_mm,
        "material": material_name(values.material),
    }
    return DecisionDraft(
        subject=_SUBJECT.format(**fields),
        body=_BODY.format(**fields),
        options=[_RESCAN, _proceed([values.tooth_fdi]), _CALL_ME],
        cited_findings=[finding_id],
    )


def fallback_draft(findings: list[FindingContext]) -> DecisionDraft:
    """Generic, deterministic wording that cites every measured value."""
    teeth = sorted({f.tooth_fdi for f in findings})
    sentences: list[str] = []
    for f in findings:
        if f.measured_mm is not None:
            need = f", and we need at least {f.threshold_mm:.1f} mm" if f.threshold_mm is not None else ""
            sentences.append(
                f"The scan for tooth {f.tooth_fdi} shows {cite(f.measured_mm)} of occlusal "
                f"clearance at the marked point{need}."
            )
        else:
            sentences.append(f"Tooth {f.tooth_fdi}: we need to confirm a detail of the prescription.")
    sentences.append(
        "A quick rescan keeps the delivery date, or you can proceed as is. "
        "Please choose how you would like to continue."
    )
    tooth_list = ", ".join(str(t) for t in teeth)
    return DecisionDraft(
        subject=f"Tooth {tooth_list}: your choice on how to continue",
        body=" ".join(sentences),
        options=[_RESCAN, _proceed(teeth), _CALL_ME],
        cited_findings=[f.id for f in findings],
    )
