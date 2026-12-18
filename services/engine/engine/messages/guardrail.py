"""Rule-based checks every decision message must pass before it reaches a dentist."""

import re

from engine.messages.schema import DecisionDraft, FindingContext, GuardrailResult

FORBIDDEN_PHRASES = [
    "fault",
    "mistake",
    "error on your part",
    "you failed",
    "poor prep",
    "inadequate",
    "should have",
    "careless",
    "fit guarantee",
    "structured field",
]

# Phrases that also match with an inflected ending ("fit guarantees", "fit guaranteed").
_ENDINGS = {"fit guarantee": "(?:s|d)?", "structured field": "s?"}

_FORBIDDEN = [
    (p, re.compile(rf"\b{re.escape(p)}{_ENDINGS.get(p, '')}\b", re.IGNORECASE))
    for p in FORBIDDEN_PHRASES
]


def cite(value: float) -> str:
    return f"{value:.2f} mm"


def _cited(body: str, value: float) -> bool:
    # Not preceded by a digit or dot, so "0.60 mm" is not satisfied by "10.60 mm".
    return re.search(rf"(?<![\d.]){re.escape(cite(value))}", body) is not None


def check_message(msg: DecisionDraft, findings: list[FindingContext]) -> GuardrailResult:
    violations: list[str] = []

    text = " ".join(
        [msg.subject, msg.body] + [f"{o.label} {o.consequence}" for o in msg.options]
    )
    for phrase, pattern in _FORBIDDEN:
        if pattern.search(text):
            violations.append(f"forbidden_phrase:{phrase}")

    keys = {o.key for o in msg.options}
    for required in ("rescan", "proceed"):
        if required not in keys:
            violations.append(f"missing_option:{required}")

    for f in findings:
        if f.measured_mm is not None and not _cited(msg.body, f.measured_mm):
            violations.append(f"measurement_not_cited:{f.id}")

    proceed = [o for o in msg.options if o.key == "proceed"]
    if proceed and not any("guarantee" in o.consequence.lower() for o in proceed):
        violations.append("proceed_consequence_missing_guarantee")

    return GuardrailResult(passed=not violations, violations=violations)
