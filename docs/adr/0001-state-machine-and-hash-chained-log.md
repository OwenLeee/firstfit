# 0001. Case state machine and hash-chained event log

## Status

Accepted

## Context

A case moves through many hands: the portal, background jobs, a technician, the dentist and the expiry sweep. Several of them can act on the same case at the same moment: a double tap on the dentist page, two lab tabs, the sweep expiring a link while the dentist answers. The lab also needs to show later what happened to a case, in order, and to notice if that record was changed.

## Decision

- **One table of allowed moves.** `TRANSITIONS` in `apps/api/src/cases/case-state.ts` lists every status and the statuses it may move to. A move that is not in the table fails with `IllegalTransitionError`, which the API returns as 409.
- **One writer.** `CaseTransitionsService` (`apps/api/src/cases/case-transitions.service.ts`) is the only code that writes `Case.status`. `transitionWith(caseId, actor, plan)` runs in one transaction: it locks the case row with `SELECT … FOR UPDATE`, reads the case, calls `plan` to choose the move, checks the table, appends the event, updates the status, and runs the `apply` callback that `plan` returned, for the rows that go with the move. If `plan` returns `null`, nothing is recorded. Anything `plan` or `apply` throws rolls the whole transaction back. The one exception to "every event changes the status" is a technician's Rx confirm, which is logged as a same-status event in a fixed set of statuses.
- **A hash chain per case.** Every move appends a `CaseEvent` with `seq`, `fromStatus`, `toStatus`, `actor`, a snake_case `payload`, `createdAt` and `prevHash`. Its `hash` is the SHA-256 of the canonical JSON of those fields, with keys sorted (`apps/api/src/cases/case-hash.ts`). The first event links to 64 zeros.
- **A check that covers more than the chain.** `verifyCaseLog` (`apps/api/src/cases/case-log.ts`) recomputes every hash and link, checks that `Case.status` equals the last event's `toStatus`, and checks every sent dentist message against its own hash and against the `decision_hash` recorded in the event that sent it. The case page shows the result.

## Consequences

- Concurrent requests on one case queue on the row lock. Each one sees the state the previous one committed, so a double submit records one event and the second request gets 409.
- The log is tamper-evident, not tamper-proof. It shows an event that was edited, removed from the middle or reordered, a status that disagrees with the log, and a sent message that was changed. It cannot show someone with database access who rewrites a whole chain, the stored messages and their hashes together. Removing the newest events shows only in the cases the README's Limits section lists.
- `plan` and `apply` must not call `transition()`: it would open a second transaction that waits on the lock the first one holds.
- The moves after the dentist's answer use the same path. `RemakesService` (`apps/api/src/remakes/remakes.service.ts`) ships a case (`SHIPPED`; a passed case goes through `READY_FOR_DESIGN` in the same transaction, as a `next` step with its own chained event), logs a remake (`REMAKE_REVIEW`) and records the lab's decision on it (`REMAKE_IN_PROGRESS`). `FollowUpService` (`apps/api/src/follow-up/follow-up.service.ts`) moves a case out of `FOLLOW_UP` with the lab's record of the call. The synthetic history is the one writer that does not go through `transitionWith`: the seed inserts finished cases with their back-dated events, built with the same hash function (`apps/api/src/cases/event-chain.ts`), and every one passes the same check.

## Alternatives considered

- **Status updates without a lock, checked with a version column.** This would need a retry loop in every caller. The row lock serialises one case at a time and keeps callers simple.
- **A database trigger for the log.** The hash would be computed in SQL, away from the TypeScript that also verifies it, and the payload is built by the domain code anyway.
- **An external append-only store or signed checkpoints.** They would make the log tamper-proof against a database administrator. That is more than a single-lab tool needs today, and the limit is written down instead.
