# Architecture

FirstFit has three parts. A React web app is used by the lab, by the portal simulator and by the dentist. A NestJS API owns the cases, runs the work in background jobs and keeps the event log. A Python engine measures the scans, reads the prescription (Rx) notes and drafts the dentist message. Postgres holds the data and the job queue. MinIO holds the scan files and the heatmaps.

The decision records in [`adr/`](./adr/) explain why each part is built the way it is.

## The system as built

```mermaid
flowchart LR
  subgraph Browser
    Lab["Lab pages<br/>/lab/cases, /lab/doctors, /portal"]
    Dentist["Dentist page<br/>/d/:token"]
  end

  subgraph Web["Web app (Vite, React, React Three Fiber)"]
    Proxy["Dev server<br/>proxies /api to the API"]
  end

  subgraph API["API (NestJS)"]
    Http["HTTP controllers<br/>cases, intake, decisions, policies, rx,<br/>remakes, follow-up, doctors, d/:token"]
    Domain["Case domain<br/>CaseTransitionsService,<br/>hash-chained CaseEvent log"]
    Metrics["Dentist metrics<br/>pure functions, per request"]
    Workers["pg-boss workers<br/>intake, qc.clearance, rx.extract,<br/>message draft, sweep"]
    Sse["GET /events<br/>in-process SSE"]
  end

  subgraph Engine["Engine (FastAPI)"]
    Geo["Clearance<br/>libigl, trimesh, GLB heatmap"]
    Rx["Rx extraction<br/>validate and merge"]
    Msg["Message draft,<br/>template, guardrail"]
  end

  Pg[("Postgres 17<br/>cases, events, decisions,<br/>pg-boss jobs")]
  Minio[("MinIO<br/>scans, heatmaps")]
  Anthropic["Anthropic API<br/>live mode only"]

  Lab --> Proxy
  Dentist --> Proxy
  Proxy --> Http
  Proxy --> Sse
  Lab -- "presigned GET" --> Minio
  Dentist -- "presigned GET" --> Minio
  Http --> Domain
  Http --> Metrics
  Metrics --> Pg
  Workers --> Domain
  Domain --> Pg
  Workers --> Pg
  Domain -- "after commit" --> Sse
  Workers -- "HTTP" --> Engine
  Http -- "HTTP: guardrail check" --> Msg
  Geo --> Minio
  Rx -.-> Anthropic
  Msg -.-> Anthropic
```

- **Web** (`apps/web`). The routes are in `src/routes.tsx`. The lab pages and the portal simulator sit inside `LabLayout`, which opens the live event stream (`src/live.ts`). The dentist page at `/d/:token` sits outside it and never opens the stream. The Vite dev server proxies `/api` to the API on `127.0.0.1:3000`.
- **API** (`apps/api`). It listens on `127.0.0.1` by default because it has no authentication yet (`src/main.ts`). `CaseTransitionsService` is the only writer of `Case.status` (ADR 0001). Five pg-boss queues carry the background work (`src/jobs/queues.ts`, ADR 0004). The API reaches the engine over HTTP with a timeout per call (`src/qc/engine.client.ts`).
- **Engine** (`services/engine`). It reads the scans from MinIO itself and writes the heatmap back. Clearance results are stored under a hash of the inputs, so the same scans and region give the same file (`engine/service.py`, ADR 0003). Rx extraction and message drafting call the Anthropic API only when `AI_MODE=live`. The default, `mock`, uses deterministic stand-ins (ADR 0006).
- **Postgres** holds the domain tables (`apps/api/prisma/schema.prisma`) and pg-boss's job tables.
- **MinIO** holds the uploaded meshes under `cases/<caseId>/<submissionId>/` and the heatmaps under `qc/<input hash>.glb`. Browsers read them through presigned URLs that last 15 minutes (ADR 0002).

## The decision loop

A scan comes in, the clearance and the Rx are worked out in parallel, and the case is decided. A flagged case goes to the dentist straight away when a pre-approved policy covers it, and otherwise to a technician who reviews a drafted message. The dentist answers on a phone-sized page. A rescan goes through the same loop again.

```mermaid
sequenceDiagram
  autonumber
  participant Portal as Portal simulator
  participant API
  participant Jobs as pg-boss workers
  participant Engine
  participant Tech as Technician
  participant Dentist

  Portal->>API: POST /intake/simulate
  API->>Jobs: intake job
  Jobs->>Jobs: create case (RECEIVED), copy meshes
  Jobs->>API: QC_RUNNING, new QC run

  par Clearance
    Jobs->>Engine: POST /v1/clearance
    Engine-->>Jobs: minimum, point, heatmap key
  and Rx
    Jobs->>Engine: POST /v1/rx/extract
    Engine-->>Jobs: fields, evidence, merge, issues
  end
  Jobs->>API: decide under the case lock (the later of the two results)
  API-->>API: QC_PASSED, QC_FLAGGED or RX_REVIEW

  alt Flagged and an enabled policy covers it
    API->>Engine: POST /v1/messages/render (template and guardrail)
    API-->>API: AWAITING_DECISION, sent by policy
  else Otherwise
    API-->>API: PENDING_REVIEW
    Jobs->>Engine: POST /v1/messages/draft
    Engine-->>Jobs: draft that passed the guardrail, or the template
    Tech->>API: review and send
    API->>Engine: POST /v1/messages/check
    API-->>API: AWAITING_DECISION, sent by technician
  end

  Note over Tech,API: The technician passes the dentist link on. A send returns it.<br/>A request sent by policy gets one when the lab issues it.
  Dentist->>API: GET /d/:token
  Dentist->>API: POST /d/:token/decision
  alt Rescan
    API-->>API: ON_HOLD
    Portal->>API: POST /intake/simulate/rescan
    API->>Jobs: intake job, then QC again on the new scan
  else Proceed as is
    API-->>API: READY_FOR_DESIGN, clearance guarantee EXCLUDED
  else Call me
    API-->>API: FOLLOW_UP
  end
```

Notes on the steps:

- Both result jobs call `QcDecider.decide` (`src/qc/qc-decider.service.ts`) after they save their result. It reads both under the case lock, so the later call decides and the earlier one records nothing.
- With the material known, its threshold decides. With it unknown, a clearance below the lowest candidate threshold is flagged against that threshold, and anything else goes to `RX_REVIEW` for a technician to confirm the material (`src/qc/decide.ts`).
- A link expires after 24 hours. The sweep, which runs every minute, moves an unanswered request to `FOLLOW_UP` (`src/qc/sweeper.ts`).
- Every status change publishes a `case.updated` event after its transaction commits. Open lab pages refetch the case when they receive it.

## After the decision: follow-up, shipping and remakes

These steps are lab actions on the case page. Each one is a single `transitionWith` under the case lock, so each writes one hash-chained event, and two people recording the same step at once record it once; the second gets 409 with what the case has now (ADR 0001).

- **Follow-up.** A case waits in `FOLLOW_UP` when the dentist asked for a call or the link ran out. The lab closes it with its own record of the call, `POST /cases/:id/follow-up`: Rescan (to `ON_HOLD`) or Proceed as is (to `READY_FOR_DESIGN`), with a note. The event is `follow_up_resolved` and names the decision request it follows up. A Proceed recorded this way excludes the clearance guarantee, as the dentist's own Proceed does (`src/follow-up/follow-up.service.ts`).
- **Ship.** `POST /cases/:id/ship` moves a case from `READY_FOR_DESIGN` to `SHIPPED`. A passed case goes from `QC_PASSED` through `READY_FOR_DESIGN` to `SHIPPED` in one transaction with two chained events (the `next` step of a planned transition). The shipped event records the guarantee status at that moment.
- **Log a remake.** `POST /cases/:id/remake` moves a shipped case to `REMAKE_REVIEW` and creates its `Remake` row. Under the lock it reads what the suggestion rests on: the lab's charge rate (`GuaranteePolicy`), the guarantee status the shipped event recorded, the measured QC run, the dentist's decision on it, any Proceed the lab recorded after a call, and the result of `verifyCaseLog` on the case. The pure rules in `src/remakes/remake-rules.ts` turn these into a suggestion:
  - a reason outside clearance (margin, contacts, shade, other) is outside the guarantee
  - a fracture, and any clearance reason on a case with no QC record, a guarantee that was pending or never applied, or a Proceed the lab recorded after a call, is "Technician judges"
  - a clearance reason on a case that shipped eligible is covered; on a case the dentist's own Proceed excluded, it is charged at the policy rate
  - when the log check fails, a clearance reason is "Technician judges" whatever the stored guarantee status says, and the reason line names the event where the check broke

  What the suggestion was computed from is stored with the remake (`suggestionBasis`), so the page can say why. The requested date is checked against the ship date and today as calendar dates in the server's time zone (`src/dates.ts`).
- **The lab's decision.** `POST /cases/:id/remake/decision` moves the case to `REMAKE_IN_PROGRESS` with an outcome: covered by the guarantee, charged per policy at a rate, a normal remake, or waived as goodwill. A decision that differs from the suggestion (another outcome, or a charge at another rate) is an override, and an override or any decision where the technician judges needs a note. The event `remake_decided` records the outcome, the rate, the suggestion and whether it was an override. This step does not run the log check again; the check happens when the remake is logged. The case page's evidence panel shows what was measured, asked and decided, and the log's state as it is when the page is read (`src/remakes/evidence.ts`, read in the same snapshot as the case).

"Charged per policy" is a recorded decision. Nothing sends an invoice or a message to the dentist.

## Synthetic history

`make seed` writes about six months of shipped cases so the dentist pages have something to count (`src/history/`). `generateHistory` is pure and deterministic: a fixed seed gives the same cases, dated back from the time of the seed, and `writeHistory` writes them in one transaction. The event chains are built ahead of time with the same hash function the live log uses (`src/cases/event-chain.ts`), and every generated case passes `verifyCaseLog`. Every history case and its events are marked `synthetic` in the data, and the case list, the case page and the dentist pages say so on screen. A few remade cases have no QC run: their events record a check done by hand outside FirstFit (`kind: 'qc_outside_firstfit'`).

The seed also writes one shipped walkthrough case on the flagged real scan, measured by the engine, so a remake can be logged on a real heatmap (`src/history/remake-walkthrough-case.ts`). It is labelled synthetic too. The seed stops before changing anything when the API or the engine does not answer. The README's "Synthetic history" section gives the generator's figures.

## Dentist metrics

`GET /doctors` and `GET /doctors/:id` compute each dentist's figures on every request (`src/doctors/`). The service loads the lab's case facts for the period, and for the dentist page also for all time, in one query each, and passes them to pure functions in `metrics.ts`. Every default (the period, the minimum case count, the shrinkage strength, the assumed remake rate and the remake cost behind the estimates) is in one file, `doctor-metrics.config.ts`. The controller passes the clock in as an argument, so a test fixes its own date.

Definitions a reader will ask about:

- The period is by scan date: a case counts in the period its scan was submitted in.
- Response time runs from the latest message sent on a case to the answer, and counts an answer by anyone at the practice, the dentist or an assistant.
- Rates are shrunk toward the lab's rate for the same period: a fixed number of pseudo-cases at the lab rate are added to the dentist's own counts, so a small count moves only a little away from the lab.
- Below the minimum case count the page shows counts only, with no adjusted rates and no suggested next step. The list of dentists is never ordered by a rate.
- The two dollar figures are labelled estimates and show their formula and inputs.

## Trust boundaries

**Public dentist page and lab UI.** The dentist page is reached only through a magic link (ADR 0005). The API answers `/d/:token` with one decision and the case fields that decision needs, and answers an unknown token and a replaced one with the same 404. Everything else in the API, including `GET /events`, is the lab side and has no authentication. That is acceptable only while the API listens on loopback. The live stream lists every case's id and status, which is why the dentist route never opens it.

**The model's output and the deterministic checks.** Nothing the model writes is trusted as it is.

- Rx fields count only with evidence copied exactly from the notes, and for the material and the tooth that evidence must name the value. A field the model read on its own is accepted only at a confidence of 0.8 or higher, and a disagreement with the form becomes an issue for a technician (ADR 0008).
- Every dentist message passes rule-based checks before it is sent, whoever wrote it: the drafter, the policy template or a technician's edit (ADR 0006).
- The clearance itself is geometry, not the model. The thresholds are lab data.

**Storage URLs.** Browsers read meshes through presigned GET URLs signed against `S3_PUBLIC_ENDPOINT`. Anyone holding a URL can read that object until it expires. The keys under `cases/` contain case ids, so they need to become opaque before any deployment (ADR 0002).

**The event log.** The hash chain makes edits visible; it does not stop them. Someone with database access can rewrite a whole chain with valid hashes. The README's Limits section says exactly what the check proves (ADR 0001).

## What changes at 10x and 100x

The code today runs as one API process, one engine and one lab. These are the changes that more volume would need, roughly in the order they would be needed.

- **Dentist metrics move to a stored summary first.** Each dentist page loads every case fact of the lab for the period and for all time, and computes the figures in memory. With about 2,000 cases that is fine; at 10x it is the first read to slow down. The pure functions stay; their input moves to a summary per dentist and day that a job updates as cases change, and the heavy reads can go to a read replica.
- **Geometry workers.** One clearance call runs on the CPU inside the engine's request. At 10x, run several engine processes behind the `qc.clearance` queue. At 100x, shard that queue across machines, and consider GPU distance queries for large meshes. The content-addressed result cache already makes a repeated request cheap.
- **A shared event bus.** Live updates are an in-process RxJS subject, so a second API process would miss events published by the first. Postgres `LISTEN/NOTIFY` is the first step because it needs no new service. A dedicated broker comes later if the fan-out needs it (ADR 0004).
- **Opaque storage keys and authentication.** Lab users need to sign in, the lab API needs to check them, and storage keys need to stop carrying case ids. Uploads would go straight from the portal to storage through presigned PUT URLs (ADR 0002).
- **A guarantee policy engine.** Today the guarantee status follows fixed rules in code: eligible after a pass with the Rx settled, excluded when the dentist proceeds as is or the lab records a Proceed after a call (`applyQcOutcome` in `src/qc/qc-decider.service.ts`, `src/dentist/dentist.service.ts`, `src/follow-up/follow-up.service.ts`). A lab's guarantee policy is one charge rate (`GuaranteePolicy`), and the remake suggestion table is code. Auto-send policies are rows matched by finding type, material, severity and language, and their approval is recorded outside the app. More labs would each need their own rules: versioned policies, an approval step recorded in the app, and a log of each change.

