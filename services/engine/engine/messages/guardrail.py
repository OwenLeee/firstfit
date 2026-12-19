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


# A millimetre value as written: "0.60 mm", "1 mm", "-0.20mm".
_MM_VALUE = re.compile(r"(?<![\d.])([-\u2212]?\d+(?:\.(\d+))?)\s?mm\b")


def _known_mm(stated: str, decimals: int, values: list[float]) -> bool:
    """Whether a stated value is one of the values, rounded to the decimals
    written; a whole number only for a whole value, so 1.5 is never "2 mm". A
    negative clearance may also be given by its size, as an overlap."""
    num = stated.replace("\u2212", "-")
    for v in values:
        for candidate in (v, abs(v)):
            if decimals == 0 and candidate != round(candidate):
                continue
            if f"{candidate:.{decimals}f}" == num:
                return True
    return False


# Sentence-level wording about the clearance guarantee on the proceed option.
_GUARANTEE_NOT = re.compile(
    r"\bguarantee[sd]?\b[^.]*\b(?:won't|won\u2019t|will not|does not|doesn't|doesn\u2019t|no longer)"
    r"\s+(?:apply|applies|cover|covers)\b"
    r"|\bnot covered by\b[^.]*\bguarantee[sd]?\b",
    re.IGNORECASE,
)
_GUARANTEE_AFFIRM = re.compile(
    r"\bguarantee[sd]?\b[^.]*\b(?:apply|applies|cover|covers|remains|stays)\b", re.IGNORECASE
)


def _guarantee_claims(consequence: str) -> tuple[bool, bool]:
    """(says the guarantee does not apply, says it does), sentence by sentence."""
    says_not = says_does = False
    for sentence in re.split(r"(?<=[.!?])\s+", consequence):
        if _GUARANTEE_NOT.search(sentence):
            says_not = True
        elif _GUARANTEE_AFFIRM.search(sentence):
            says_does = True
    return says_not, says_does


def check_message(msg: DecisionDraft, findings: list[FindingContext]) -> GuardrailResult:
    violations: list[str] = []

    text = " ".join(
        [msg.subject, msg.body] + [f"{o.label} {o.consequence}" for o in msg.options]
    )
    for phrase, pattern in _FORBIDDEN:
        if pattern.search(text):
            violations.append(f"forbidden_phrase:{phrase}")

    keys = {o.key for o in msg.options}
    seen: set[str] = set()
    for o in msg.options:
        if o.key in seen:
            violations.append(f"duplicate_option:{o.key}")
        seen.add(o.key)
    for required in ("rescan", "proceed"):
        if required not in keys:
            violations.append(f"missing_option:{required}")

    for f in findings:
        if f.measured_mm is not None and not _cited(msg.body, f.measured_mm):
            violations.append(f"measurement_not_cited:{f.id}")

    # Every millimetre value must be a measurement or a threshold from the findings.
    known = [v for f in findings for v in (f.measured_mm, f.threshold_mm) if v is not None]
    stated_text = " ".join([msg.subject, msg.body] + [o.consequence for o in msg.options])
    for m in _MM_VALUE.finditer(stated_text):
        if not _known_mm(m.group(1), len(m.group(2) or ""), known):
            violations.append(f"unknown_mm_value:{m.group(0)}")

    # Proceeding must say the clearance guarantee does not apply, and not that it does.
    for o in msg.options:
        if o.key != "proceed":
            continue
        says_not, says_does = _guarantee_claims(o.consequence)
        if not says_not:
            violations.append("proceed_consequence_missing_guarantee")
        elif says_does:
            violations.append("proceed_consequence_claims_guarantee")

    return GuardrailResult(passed=not violations, violations=violations)
