"""Approved message templates and the deterministic fallback draft."""

from engine.messages.guardrail import cite
from engine.messages.schema import DecisionDraft, DecisionOption, FindingContext, TemplateValues

MATERIAL_NAMES = {
    "zirconia": "zirconia",
    "lithium_disilicate": "lithium disilicate",
    "pfm": "PFM",
    "full_metal": "full metal",
}

_SUBJECT = "Tooth {tooth_fdi}: occlusal clearance below {threshold_mm:.1f} mm — your choice"
_BODY = (
    "The scan for tooth {tooth_fdi} shows {measured_mm:.2f} mm of occlusal clearance at the "
    "marked point. For {material} we need at least {threshold_mm:.1f} mm. If the patient is "
    "still in the chair, a quick rescan after adjusting the prep keeps the delivery date. "
    "You can also proceed as is."
)

_RESCAN = DecisionOption(
    key="rescan",
    label="Rescan now",
    consequence="Delivery date unchanged if the rescan arrives within 24 hours.",
)
_PROCEED = DecisionOption(
    key="proceed",
    label="Proceed as is",
    consequence="We start the design now. This area is not covered by the fit guarantee.",
)
_CALL_ME = DecisionOption(
    key="call_me", label="Call me", consequence="A technician calls you to discuss."
)


class UnknownTemplate(KeyError):
    pass


_TEMPLATES = {("clearance-below-threshold", 1, "en")}


def material_name(material: str | None) -> str:
    if material is None:
        return "this material"
    return MATERIAL_NAMES.get(material, material.replace("_", " "))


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
        options=[_RESCAN, _PROCEED, _CALL_ME],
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
        options=[_RESCAN, _PROCEED, _CALL_ME],
        cited_findings=[f.id for f in findings],
    )
