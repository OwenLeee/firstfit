# 0006. LLM drafts behind a rule-based guardrail, with a template fallback and a mock mode

## Status

Accepted

## Context

A flagged case needs a short message to the dentist: what was measured, against what threshold, and the options with what each one means. A language model writes clearer messages than a fixed template, especially when a case has several findings or an Rx question. But a message that blames the dentist, misquotes a measurement, invents a number, or says the guarantee still applies after proceeding would do real harm. The system must also run, and be tested, without model credentials.

## Decision

- **Rule-based checks on every message.** `check_message` (`services/engine/engine/messages/guardrail.py`) fails a message that:
  - uses a forbidden phrase, such as "mistake", "should have", "poor prep" or "careless" (the full list is `FORBIDDEN_PHRASES`)
  - lacks the rescan or the proceed option, or repeats an option
  - does not quote each measured value, written to two decimals in mm
  - states a millimetre value that is neither a measured value nor a threshold
  - has a proceed option that does not say the clearance guarantee won't apply, or says that it does
- **Every path to the dentist runs the checks.** The drafter checks its own drafts. A policy's template is rendered and checked before it is sent automatically; a failure sends the case to review instead. A technician's edited message is checked again by the API before sending, and a failure returns 422 with the broken rules (`apps/api/src/decisions/decisions.service.ts`).
- **Draft, check, retry, then fall back.** `draft_message` (`services/engine/engine/messages/drafter.py`) asks the drafter for a draft, checks it, and on failure asks once more with the names of the broken rules. After two attempts it uses a deterministic template draft (`templates.py`) and reports `source: "template"`. The option labels are fixed; the model writes only the subject, the body and the consequences.
- **A mock mode that is the default.** `AI_MODE` is `mock` or `live`; the engine refuses to start with any other value (`services/engine/engine/ai.py`). In mock mode a deterministic drafter and a rule-based Rx extractor stand in for the model, so the whole loop runs offline. In live mode the client has a 10-second timeout and no SDK retries; the code's own single retry is the only one. If the live client cannot be built, for example without credentials, a stand-in returns a failure: drafting falls back to the template, and the Rx goes to a technician.

## Consequences

- No message reaches a dentist without passing the same rules, whoever wrote it.
- The committed evals measure the drafter ([Evals](../evals.md)): 10 of 10 drafts passed the guardrail with no template fallbacks, in mock mode and in the committed live run with `claude-sonnet-5-5`.
- The guardrail checks wording and numbers, not tone or medical accuracy. A message can pass and still read badly, so a technician reviews every message that no policy covers.
- Mock mode makes tests and CI deterministic, but its drafts and extractions are simpler than the model's. The mock Rx results are lower for that reason.

## Alternatives considered

- **Templates only.** Safe and predictable, but they read poorly for several findings or an Rx question, and every new case shape needs a new template. They remain the fallback.
- **A second model as the judge.** It could catch tone, but its verdict would itself need checking. Rules are deterministic and testable.
- **Sending model drafts without checks, with a technician always reviewing.** That relies on a busy person catching a wrong number, and it rules out sending automatically.
