# FirstFit

FirstFit checks a crown preparation for occlusal clearance while the patient is still in the chair.

A crown needs enough room between the prepared tooth and the opposing tooth. Zirconia, for example, needs about 1 mm. When the clearance is too small, the problem usually surfaces days later at the dental lab, and the fix is a rescan, a remake or a crown that is too thin. FirstFit measures the clearance from the intra-oral scan as soon as the scan arrives. It shows the result as a 3D heatmap with a pin at the tightest point, so the clinic can decide on a rescan before the patient leaves.

## What it does end to end

1. A clinic submits an intra-oral scan and a prescription (Rx) through the portal simulator.
2. The engine extracts the material and tooth from the Rx text and measures the clearance from the scan.
3. The result is checked against the clearance threshold for that material. Cases that match an enabled auto-send policy go out automatically. Cases with an unclear or conflicting Rx wait in the lab's review queue with a drafted message.
4. The dentist gets a link to a phone-sized page that shows the measurement and lists the options, such as rescanning now, with what each one means. The lab detail page updates live when the dentist answers.
5. A rescan is checked the same way. A passing rescan carries the "FirstFit Guaranteed" badge, which means the lab covers a remake caused by insufficient occlusal clearance on that tooth (and nothing wider). Choosing to proceed as is means that clearance guarantee will not apply to the tooth. The case history is a hash-chained event log that can be verified.

How it is built:

- A Python engine (FastAPI, libigl) computes the signed distance from every vertex of the prepared tooth to the opposing arch. It writes the result as a GLB mesh with a per-vertex `_clearance` attribute. It also extracts the Rx fields and drafts the dentist message.
- A NestJS API stores cases and runs QC as a background job (pg-boss). Each status change is recorded in a hash-chained event log, and live updates reach the lab UI over server-sent events.
- A React app (Vite, React Three Fiber) has the portal simulator, the lab case list and detail with the heatmap, the review queue and the dentist page.

## Engineering docs

- [`docs/walkthrough.md`](docs/walkthrough.md): an end-to-end walkthrough, step by step, and how to check it on a throwaway database.
- [`docs/architecture.md`](docs/architecture.md): the system as built, the decision loop, trust boundaries and what changes at larger scale.
- [`docs/adr/`](docs/adr/): decision records.
  - [0001](docs/adr/0001-state-machine-and-hash-chained-log.md) Case state machine and hash-chained event log
  - [0002](docs/adr/0002-large-files-and-presigned-urls.md) Large files in object storage, read through presigned URLs
  - [0003](docs/adr/0003-server-side-geometry.md) Clearance computed on the server with libigl
  - [0004](docs/adr/0004-sse-and-pg-boss.md) Background work on pg-boss, live updates over server-sent events
  - [0005](docs/adr/0005-dentist-magic-link.md) Dentist answers through a magic link
  - [0006](docs/adr/0006-llm-guardrail-fallback-and-mock-mode.md) LLM drafts behind a rule-based guardrail, with a template fallback and a mock mode
  - [0007](docs/adr/0007-tiered-approval.md) Tiered approval: auto-send policies and technician review
  - [0008](docs/adr/0008-rx-extraction-trust-boundary.md) Rx extraction: the model reads, deterministic code decides

## Layout

- `services/engine`: Python geometry engine (FastAPI)
- `apps/api`: NestJS API
- `apps/web`: React web app
- `packages/contracts`: generated OpenAPI contracts shared by the apps
- `data`: data notes (see `data/README.md`)

## Prerequisites

Docker, Node 26, pnpm 12, uv.

## Setup

```sh
cp .env.example .env
pnpm install
cd services/engine && uv sync
```

## Run

```sh
make up           # Postgres and MinIO
make dev-engine   # terminal 1: engine on :8000
make dev-api      # terminal 2: API on 127.0.0.1:3000
# A database created before the latest migration needs `make reset` once: the migration adds required columns.
make seed         # needs engine and API running; resets case data, writes ~2,000 synthetic cases, then starts 2 cases
make dev-web      # terminal 3, then open http://localhost:5173/lab/cases
```

`make seed` clears all case data in the database named by `DATABASE_URL`, writes about 2,000 synthetic shipped cases (see [Synthetic history](#synthetic-history)) and one shipped case on the flagged real scan, then starts the `fcz-auto` and `rx-conflict` scenarios through the API at `API_URL`. Running it again gives the same 2,003 cases, with the history dated back from the time of the run. It refuses a database that is not on `localhost` or `127.0.0.1` unless `FORCE_SEED=1` is set, and stops without changing anything when the API or the engine is not running (the engine measures the shipped case's scan). It uses the scans in `data/cases/b2b-flagged` and `data/cases/b2b-passed` when present, otherwise procedural scans.

## Synthetic history

The per-dentist figures need months of cases, so `make seed` writes a synthetic history (`apps/api/src/history/`). Every one of these cases is marked synthetic in the database and the UI; none is a real patient case. The history is generated from a fixed seed (`HISTORY_SEED = 20261218`), so every run writes the same cases, dated back from the time of the run.

- **Dentists:** 30 synthetic dentists: Dr. A. Lee and Dr. M. Novak (also used by the two live cases) and Dr. P. Haddad, Dr. J. Moreau, Dr. S. Okafor, Dr. R. Lindqvist, Dr. K. Tanaka, Dr. L. Fischer, Dr. N. Patel, Dr. E. Rossi, Dr. T. Nguyen, Dr. H. Schmidt, Dr. C. Alvarez, Dr. D. Kowalski, Dr. F. Mensah, Dr. G. O'Brien, Dr. I. Petrov, Dr. Y. Cohen, Dr. B. Silva, Dr. V. Andersen, Dr. W. Chen, Dr. O. Dubois, Dr. U. Kaya, Dr. Z. Hosseini, Dr. Q. Murphy, Dr. M. Varga, Dr. S. Ito, Dr. R. Costa, Dr. A. Brennan and Dr. E. Juarez. Dr. P. Haddad has 12 cases, too few to compare; Dr. J. Moreau answers slowly (median about 3 hours); Dr. A. Lee's scans are flagged far more often than the lab's.
- **Cases:** 2,000, scans submitted between 182 and 25 days before the run, split between the dentists by a weight each. Material: zirconia 60%, lithium disilicate 25%, PFM 10%, full metal 5%, with the seeded lab's thresholds.
- **Flags:** each dentist has a clearance-flag rate (mostly 6-15%, three at 22-28%, Dr. A. Lee 35%), x1.6 for lithium disilicate and PFM, whose threshold is 1.5 mm. About 16% of the synthetic cases are clearance-flagged (331 of 2,000). That is high on purpose, so each dentist has enough flagged cases to show a rate; it is not an estimate of how often real scans are flagged.
- **Decisions:** a flagged zirconia case is sent at once under auto-send policy #3; other materials go through technician review first. The dentist chooses Rescan now 60%, Proceed as is 30%, Call me 10%, after a log-normal time around their median (10% take 2-20 hours). A Call me case is closed by the lab 1-3 days later, rescan or proceed, half each. A rescan's second run passes 90% of the time; otherwise the dentist proceeds.
- **Shipping:** every case ships 4-10 days after its last QC and at least 22 days before the run, so no history case is open or waiting for review. Scans arrive and cases ship between 08:00 and 18:00 local time.
- **Remakes:** clearance-related remakes on 7% of the cases that shipped after Proceed as is on a clearance flag, 0.5% of the others; other reasons (margin or seating, contacts, shade, fracture, other) at each dentist's rate, mostly 1-3%, three at 6-10%. They are logged 7-40 days after shipping and all decided: the lab follows the suggestion 85% of the time, waives as goodwill 10% and chooses another outcome with a note 5%; where the technician judges, the four outcomes are equally likely. At least one clearance remake is on a case the lab closed as Proceed after a call, which the technician judges. About 2% of remakes are on cases with no QC run at all, at least one of them for a clearance reason. These few cases record a check done by hand outside FirstFit (`qc_outside_firstfit` in the event log): only the generated history contains such events, since a live case always runs QC in FirstFit.
- **Measurements:** a passing scan measures from just over its threshold up to 1.7 times it, and stays below 2.0 mm, the top of the clearance ruler.
- **Records:** every case has a valid hash-chained event log with back-dated times and passes the same log check as a live case. The history has no scan files; its case pages show no 3D view.

The shipped walkthrough case is also synthetic: Dr. A. Lee's zirconia crown on tooth 36, made from the flagged real scan (`data/cases/b2b-flagged`, or the procedural flagged scan when the real one is not downloaded). The engine measures it (0.60 mm) when the seed runs; it was sent under policy #3, answered Proceed as is, and shipped 21 days before the run, so it is the newest shipped case and a remake can be logged on it.

## AI mode

`AI_MODE=mock` (the default in `.env.example`) uses deterministic stand-ins for Rx extraction and message drafting, so everything runs offline. To run against the model, set `AI_MODE=live` and provide credentials:

```sh
ant auth login   # or set ANTHROPIC_API_KEY
```

## Evals

```sh
make eval-rx             # Rx extraction, mock, checks the gates
make eval-messages       # dentist message guardrails, mock, checks the gates
make eval-rx-live        # needs credentials
make eval-messages-live  # needs credentials
```

`make test` runs both mock evals as part of the engine tests.

| Eval | Metric | Mock (committed) | Live (committed) |
|---|---|---|---|
| Rx extraction, live model claude-haiku-5-5 (n=30) | wrong but high confidence | 0 | 0 |
| | conflict recall | 1.0 | 1.0 |
| | material accuracy | 0.80 | 1.0 |
| | tooth number (FDI) accuracy | 0.90 | 1.0 |
| | unresolved rate | 0.4667 | 0.2667 |
| | mean latency | – | 1.3 s |
| Dentist messages, live model claude-sonnet-5-5 (n=10) | guardrail pass | 10/10 | 10/10 |
| | fallbacks to the template | 0 | 0 |

"Guardrail pass" counts the drafts the drafter wrote that passed the same checks the service applies before any message is sent: no blaming or forbidden wording, rescan and proceed options with no option repeated, every measured value quoted, no millimetre value other than a measured value or a threshold, and a proceed option that says the clearance guarantee does not apply. A draft replaced by the template fallback does not count as a pass.

Mock results are in `services/engine/engine/evals/results/`. The mock extractor only handles clear cases, so its accuracy is lower and it leaves many cases unresolved. The live runs write `rx-live.json` and `messages-live.json` next to them.

The first live Rx run scored 0.9333 on material: the model did not know that Katana and Lava Plus are zirconia brands, so it held those cases for a technician. A rerun of a conflict case also showed the model sometimes returned no unit when the notes had no tooth number, which let the form's material through unchallenged. The fix gives the prompt the material glossary from `engine/rx/vocab.py`, with more brand names, and asks for one unit even without a tooth number. Live runs vary a little between runs; the gates (no wrong-but-confident result, full conflict recall, material accuracy of at least 0.95) held on two consecutive runs.

## Limits

- Clearance thresholds per material are reference values, not clinical advice.
- The bite is assumed to be aligned: the two arches are used in the pose they were scanned in.
- The tooth numbering assumes the scan frame is RAS (see `data/README.md`).
- Live updates use an in-process event stream, so they work with a single API process only.
- The lab API has no authentication yet. Presigned file URLs contain case ids, so opaque keys are needed before any deployment.
- Dentist links are shown in the lab UI instead of being emailed.
- A technician can't confirm, on a flagged case, a material whose minimum the scan already meets; the lab checks the material with the dentist instead.
- A tooth that differs from the scanned tooth cannot be settled in the app, so the case stays pending until the dentist is asked or a new scan is sent.
- When the lab confirms the material after the message was sent, the dentist is not notified, so the dentist page and the message can still ask about the material. A follow-up message is not built yet.
- The evidence the model quotes for a material must name that material, and the evidence for a tooth must contain that tooth number. When the notes name several materials, which one belongs to the tooth is the model's reading, accepted at a confidence of 0.8 or higher; it is not checked further.
- A case in follow-up is closed by the lab recording what was agreed on a call; the dentist does not confirm that record.
- "Charged per policy" is a decision the lab records on a remake, not an invoice. Nothing charges, notifies or rates a dentist automatically.
- Names on remakes, remake decisions and follow-up records are free text, since there is no sign-in.
- Dentist metrics are computed on every request from the case rows, over mostly synthetic history.
- The shipped walkthrough case reuses the flagged real scan and is labelled synthetic.
- Calendar dates (a remake's requested date, checked against the ship date and today) use the server's time zone. A time-zone setting per lab is not built.
- A request sent automatically has no dentist link until the lab issues one.
- The measured region is a sphere supplied with the scan, not a segmented tooth.
- The minimum is the single lowest vertex in the region, so scan noise at one vertex moves it.
- A region whose median distance is inside the opposing arch is treated as having inverted normals, and its sign is flipped.
- Prep vertices whose nearest opposing point is on the open border of the opposing scan have no opposing surface above them and are left out of the measurement, with a warning.
- The event-log check proves that no recorded event was edited, removed from the middle or reordered, that the case's status agrees with the last event, and that each sent message still matches the hash recorded when it was sent. Removing the newest events shows only when the last event left records a status other than the case's current one, or when a removed event sent a message. It does not detect someone with database access who rewrites the whole chain, the stored messages and their hashes together.

## Tests

```sh
make test         # engine (pytest) and node packages; needs Postgres up
```

## Contracts

`pnpm contracts:gen` regenerates the engine and API OpenAPI documents and the typed clients. CI fails if the result differs from what is committed (`git diff --exit-code packages/contracts`).

## Data

No scan data is committed. Unit tests use procedural fixtures. The demo can also use one real intra-oral scan pair from the Bits2Bites dataset (CC BY-NC-SA 4.0), which you download yourself. It has a simulated crown preparation. See `data/README.md` for download steps, licence and citations.
