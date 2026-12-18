"""Material vocabulary and synonym matching for prescription notes."""

import re
from typing import Literal, get_args

from pydantic import BaseModel, Field, create_model

Material = Literal["zirconia", "lithium_disilicate", "pfm", "full_metal", "other"]
MATERIALS: tuple[str, ...] = get_args(Material)

MATERIAL_SYNONYMS: dict[Material, tuple[str, ...]] = {
    "zirconia": (
        "zirconia",
        "zirc",
        "zr",
        "fcz",
        "bruxzir",
        "katana",
        "lava plus",
        "lava esthetic",
        "cercon",
        "prettau",
        "zolid",
        "zenostar",
        "ips e.max zircad",
        "full contour zr",
        "full-contour zirconia",
        "氧化鋯",
    ),
    "lithium_disilicate": (
        "e.max",
        "emax",
        "e max",
        "ips e.max",
        "lithium disilicate",
        "lds",
        "initial lisi",
    ),
    "pfm": ("pfm", "porcelain fused to metal", "porcelain-fused-to-metal", "metal ceramic"),
    "full_metal": ("fgc", "fmc", "full gold", "full cast", "gold crown", "full metal"),
}


# How a material is named to a dentist in a message.
MATERIAL_DISPLAY_NAMES: dict[str, str] = {
    "zirconia": "zirconia",
    "lithium_disilicate": "lithium disilicate (e.max)",
    "pfm": "PFM",
    "full_metal": "full-metal",
    "other": "another material",
}


# Each field is fixed to its name, so the names are in the OpenAPI document too.
MaterialDisplayNames: type[BaseModel] = create_model(
    "MaterialDisplayNames",
    **{m: (Literal[name], ...) for m, name in MATERIAL_DISPLAY_NAMES.items()},  # type: ignore[call-overload, valid-type]
)


# What each abbreviation in MATERIAL_SYNONYMS stands for, keyed lowercase.
MATERIAL_ABBREVIATIONS: dict[str, str] = {
    "fcz": "full-contour zirconia",
    "zr": "zirconia",
    "lds": "lithium disilicate",
    "pfm": "porcelain fused to metal",
    "fgc": "full gold crown",
    "fmc": "full metal crown",
}

# Fixed like MaterialDisplayNames, so the expansions are in the OpenAPI document.
MaterialAbbreviations: type[BaseModel] = create_model(
    "MaterialAbbreviations",
    **{a: (Literal[full], ...) for a, full in MATERIAL_ABBREVIATIONS.items()},  # type: ignore[call-overload, valid-type]
)


def display_material(material: str | None) -> str:
    if material is None:
        return "the material"
    return MATERIAL_DISPLAY_NAMES.get(material, material.replace("_", " "))


def material_glossary() -> str:
    """One line per material listing the names, abbreviations and brands that mean it."""
    return "\n".join(f"- {m}: {', '.join(terms)}" for m, terms in MATERIAL_SYNONYMS.items())


def _is_cjk(term: str) -> bool:
    return any("一" <= ch <= "鿿" for ch in term)


def _pattern(term: str) -> str:
    esc = re.escape(term)
    if _is_cjk(term):
        return esc
    return rf"(?<![A-Za-z0-9]){esc}(?![A-Za-z0-9])"


# Longest terms first so "ips e.max" wins over "e.max".
_TERMS: list[tuple[Material, str]] = sorted(
    ((m, t) for m, terms in MATERIAL_SYNONYMS.items() for t in terms),
    key=lambda mt: -len(mt[1]),
)
_REGEX = re.compile(
    "|".join(f"(?P<g{i}>{_pattern(t)})" for i, (_, t) in enumerate(_TERMS)),
    re.IGNORECASE,
)


class MaterialMention(BaseModel):
    """A term in the notes that names a material; notes[start:end] == text."""

    material: Material
    text: str
    start: int = Field(description="Offset of the first character, in Unicode code points")
    end: int = Field(description="Offset after the last character, in Unicode code points")


def find_material_mention_spans(notes: str) -> list[MaterialMention]:
    """Every material term in the notes with its offsets, in order of appearance."""
    out: list[MaterialMention] = []
    for m in _REGEX.finditer(notes):
        idx = int(m.lastgroup[1:])  # type: ignore[index]
        material = _TERMS[idx][0]
        out.append(MaterialMention(material=material, text=m.group(0), start=m.start(), end=m.end()))
    return out


def find_material_mentions(notes: str) -> list[tuple[Material, str]]:
    """Return (material, exact matched substring) in order of appearance."""
    return [(m.material, m.text) for m in find_material_mention_spans(notes)]


def normalize_material(text: str | None) -> Material | None:
    if text is None or not text.strip():
        return None
    cleaned = text.strip()
    canon = re.sub(r"[\s_-]+", "_", cleaned).casefold()
    if canon in MATERIALS:
        return canon  # type: ignore[return-value]
    for material, term in _TERMS:
        if cleaned.casefold() == term.casefold():
            return material
    mentions = find_material_mentions(cleaned)
    if mentions:
        distinct = {m for m, _ in mentions}
        return mentions[0][0] if len(distinct) == 1 else "other"
    return "other"
