# 0008. Rx extraction: the model reads, deterministic code decides

## Status

Accepted

## Context

The material decides the clearance threshold: zirconia needs 1.0 mm in the seeded lab, lithium disilicate 1.5 mm. Dentists often leave the structured material field empty and write it in the notes instead, in shorthand or by brand name ("FCZ", "Katana"). Sometimes the form and the notes disagree. A model reads these notes well, but a wrong material read with confidence would apply the wrong threshold and could send a wrong message automatically (ADR 0007).

## Decision

- **The model returns fields with evidence.** For each restoration unit in the notes, the model returns the tooth number, restoration type, material and shade. Each value comes with a confidence and an `evidence_span` copied from the notes (`services/engine/engine/rx/extractors.py`). The prompt includes the material glossary from `engine/rx/vocab.py`: every name, abbreviation and brand the lab maps to each material.
- **The evidence is checked.** `validate_llm_output` (`engine/rx/validate.py`) drops any value whose span is missing or is not an exact substring of the notes. A material span must name that material and no other, through the same vocabulary. A tooth span must contain that tooth number on its own, and the number must be a valid FDI tooth. A dropped value is cleared and listed in `dropped_fields`.
- **A deterministic merge.** `merge_rx` (`engine/rx/merge.py`) combines the structured form and the checked model output field by field. Form and notes agreeing resolve the field. A disagreement is an `rx_conflict` issue, and both materials become candidates. A value only the notes give resolves the field when its confidence is at least 0.8 (`CONFIDENCE_MIN`); below that it is an `rx_low_confidence` issue. A missing value is an `rx_missing` issue.
- **The API decides with what is resolved.** With the material resolved, its threshold applies. With it unresolved, a clearance below every candidate's threshold is flagged anyway; otherwise the case waits in `RX_REVIEW` for a technician to confirm the material (`apps/api/src/qc/decide.ts`). If extraction fails for good, a stand-in result with one material issue takes its place, so the case goes to a technician (`apps/api/src/rx/stand-in.ts`).

## The glossary fix

The first live Rx run scored 0.9333 on material accuracy. The model did not know that Katana and Lava Plus are zirconia brands, so it held those cases for a technician. A rerun of a conflict case also showed the model sometimes returned no unit when the notes had no tooth number. The fix put the glossary from `vocab.py`, with more brand names, into the prompt, and asked for one unit even without a tooth number. The committed live run with `claude-haiku-5-5` (n=30) has no wrong-but-confident result, full conflict recall, and material and tooth accuracy of 1.0 ([Evals](../evals.md)).

## Consequences

- A model value that cannot point to its own words in the notes is never used. A confident guess is not enough.
- Every unresolved or conflicting field reaches a technician as a named issue, with the evidence highlighted in the notes.
- When the notes name several materials, which one belongs to the tooth is still the model's reading, accepted at 0.8 or higher. [Limits](../limits.md) lists this.
- The glossary is code. A new brand needs a line in `vocab.py`, which also improves the mock extractor and the evidence check.

## Alternatives considered

- **Regular expressions only.** The mock extractor works this way. It handles clear notes but leaves many unresolved: the committed mock run has a material accuracy of 0.80 and an unresolved rate of 0.4667.
- **Trusting the model's fields directly.** Simpler, but a confident misreading would apply the wrong threshold without anyone looking.
- **A higher confidence gate.** It would send more cases to review. A material or tooth read from the notes already needs evidence that names it, so the gate stays at 0.8.
