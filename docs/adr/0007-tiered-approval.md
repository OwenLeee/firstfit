# 0007. Tiered approval: auto-send policies and technician review

## Status

Accepted

## Context

A flagged case should reach the dentist while the patient is still in the chair. Waiting for a technician to review every message adds minutes or hours. But not every case is simple: an unclear Rx, several findings, or a dentist who prefers a call needs a person. The lab must decide in advance which cases may go out on their own, and must be able to stop that at once.

## Decision

- **Pre-approved policies.** An `AutoSendPolicy` row (`apps/api/prisma/schema.prisma`) names a finding type, a material, the highest severity it covers, a language, a message template and its version. It also records who approved it (`approvedBy`) and when (`approvedAt`), and whether it is `enabled`. The seed creates one policy, #3, for zirconia crowns with clearance below the threshold (`apps/api/src/reference/reference-data.ts`).
- **A strict match.** `matchAutoPolicy` (`apps/api/src/decisions/auto-policy.ts`) sends a case automatically only when all of these hold: it has exactly one finding and it is a clearance finding; the material came from the structured Rx or the notes, not left unresolved; the dentist does not prefer a call; and an enabled policy covers that finding type, material, severity and language. The policy's template must then render and pass the guardrail (ADR 0006).
- **Everything else goes to a technician**, with the reason recorded in the event: `rx_issue`, `multiple_findings`, `doctor_prefers_call`, `policy_disabled`, `no_policy`, `template_failed_guardrail` or `template_unavailable`. A draft is written in the background for the technician to edit and send.
- **The send is recorded either way.** The event that sends a message records `approval_mode` (`auto_policy` or `technician`), the policy id and number or the reviewer's name, and the decision's hash (ADR 0001). The lab can list the requests sent by a policy (`GET /decisions/auto-sent`).
- **Withdrawing a policy.** `PATCH /policies/:id` with `{ "enabled": false }` switches a policy off (`apps/api/src/policies/policies.controller.ts`). The lab case list shows each policy with its approver and an on/off switch. The router reads the policy again under the case lock, so the switch applies to the next case routed, including one already flagged whose message has not gone out.

## Consequences

- The common, clear case goes out in the time it takes to measure it. Anything unusual waits for a person.
- Withdrawing a policy is one click and takes effect at once. Messages already sent stay sent.
- Approval happens outside the app. `approvedBy` and `approvedAt` are stored on the policy, but the app has no step to create or approve a policy; the seed writes them. The switch is not recorded in any log, and with no authentication the app cannot say who used it.
- The match trusts a material read from the notes. That is safe only because of the evidence and confidence checks in ADR 0008.

## Alternatives considered

- **A technician reviews everything.** Safest, but slow at exactly the moment speed matters.
- **Send everything the model drafts.** Fast, but the lab gives up control over what goes out under its name.
- **A score threshold instead of explicit policies.** Harder for a lab manager to read and approve than "zirconia, clearance, English, template v1".
