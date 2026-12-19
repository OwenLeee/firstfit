# 0004. Background work on pg-boss, live updates over server-sent events

## Status

Accepted

## Context

Most of the work on a case happens after the request that started it: copying scans, measuring the clearance, reading the Rx, drafting a message, expiring links. This work must survive a crash and be retried, and it must not run twice in a way that records two outcomes. The lab pages should show the result as soon as it is recorded, without the technician reloading.

## Decision

- **pg-boss queues in the same Postgres.** `BossService` (`apps/api/src/jobs/boss.service.ts`) owns one pg-boss instance and creates five queues (`apps/api/src/jobs/queues.ts`): `intake.process`, `qc.clearance`, `rx.extract`, `message.draft-single` and `ops.sweep`. Jobs are retried twice, 5 seconds apart. The draft queue allows one waiting or running job per decision.
- **Jobs are safe to run again.** pg-boss delivers at least once, so each worker checks state before it writes. The QC worker skips a case that has left `QC_RUNNING` or a run that is not the latest, and saves the clearance once under a row lock on the run. Every status change goes through `transitionWith` under the case lock (ADR 0001). On the last failed attempt the worker records a fixed error text on the case, so the lab sees a retry button instead of a case that spins forever. An engine 4xx is not retried.
- **A sweep every minute** (`apps/api/src/qc/sweeper.ts`) picks up what a crashed process left behind: QC runs stuck for 5 minutes, flagged cases never routed after 30 seconds, drafts whose job was lost after 5 minutes, and dentist links that expired unanswered.
- **Live updates over SSE.** After a transition commits, `CaseTransitionsService` publishes `{ caseId, status }` on `LiveEvents`, an in-process RxJS subject (`apps/api/src/events/live-events.service.ts`). `GET /events` streams it, with a ping every 15 seconds. The web app refetches its case queries on every event and on every reconnect, because events are not stored (`apps/web/src/live.ts`).

## Consequences

- No extra service to run: the queue, the domain data and the case lock share one database, and a job can be queued right after the write that needs it.
- **The single-process limit.** An event published in one API process reaches only the clients connected to that process. With two API processes behind a load balancer, a lab page would miss the updates from jobs that ran in the other one. The README lists this under Limits. pg-boss itself already works across processes; only the live updates do not.
- Events carry no data beyond the id and status. A missed event costs nothing more than a stale page until the next event or reconnect.

## When to move to a shared bus

Move when the API runs as more than one process. The first step is Postgres `LISTEN/NOTIFY`: each process `LISTEN`s on one channel and feeds what it hears into its local subject, and `publish` becomes a `NOTIFY` after commit. It needs no new service and keeps the event shape. A dedicated broker becomes worth it only if the fan-out or the payloads outgrow what `NOTIFY` carries.

## Alternatives considered

- **Redis with BullMQ.** A second stateful service to run and back up. With pg-boss the jobs sit in the database that already holds the cases, and the jobs that would act on case data are cleared with it (`resetCaseData` in `apps/api/src/reference/reference-data.ts`).
- **WebSockets.** Updates only go from server to browser, so SSE is enough and reconnects by itself.
- **Polling.** Simple, but either slow to show a dentist's answer or heavy on the API.
