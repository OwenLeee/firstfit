# FirstFit API

NestJS service that owns cases from intake to shipping and remakes. It stores cases, scan files (S3/MinIO) and a hash-chained event log of every status change, runs the background jobs through pg-boss, and calls the Python engine over HTTP for clearance, Rx extraction, message drafting and the message guardrail.

## What it does

- **Intake** (`/intake`): the portal simulator lists scenarios and accepts a new submission or a rescan of a case on hold. Each submission is processed by the `intake.process` job, which creates the case (or attaches the rescan), copies the scan files to the case's own keys and starts QC. When that job fails for good after the case exists, the case shows the cause in `qcError`, and retrying QC on that case re-sends the intake job.
- **QC**: the `qc.clearance` job asks the engine for the clearance and heatmap of the latest QC run, and the `rx.extract` job asks it to read the material, tooth and shade from the Rx notes. The decider then compares the minimum with the lab's threshold for the material and moves the case to passed, flagged or Rx review. A case whose QC job failed for good can be retried (`POST /cases/:id/qc/retry`); on a case still RECEIVED or ON_HOLD the same endpoint retries the failed scan intake.
- **Rx review** (`POST /cases/:id/rx/confirm`): a technician confirms the material, tooth or shade the Rx left open.
- **Decisions**: a flagged case is sent to the dentist automatically when an enabled auto-send policy covers it and the policy's template passes the guardrail; otherwise it waits for a technician with a drafted message (`message.draft-single` job). The technician sends, redrafts or issues a new link (`/cases/:id/decision-request/*`). Every message is checked by the engine's guardrail before it is sent. `GET /decisions/auto-sent` lists automatically sent requests, and `/policies` lists the auto-send policies and turns them on or off.
- **Dentist page** (`/d/:token`): the magic link shows the measurement and the options that were sent, and records the dentist's choice, which must be one of those options.
- **Cases** (`GET /cases`, `GET /cases/:id`): the case list a page at a time (`page` from 1, `pageSize` up to 100, default 20; `view` is `open` by default, `review` for the cases that need review, `shipped` or `all`; `status` for one status), newest first, with the number of cases in the view and the number that need review; and the detail view, including the event log and the result of checking it (`chain`): every event's hash and link, the case's status against the last event, and each sent message against the hash recorded when it was sent.
- **Live updates** (`GET /events`): server-sent events when a case changes, from an in-process stream (one API process only).
- **Sweep** (`ops.sweep` job, every minute): marks QC runs that did not finish as stuck, re-sends lost draft jobs, routes flagged cases left unrouted and expires unanswered dentist links.
- **Follow-up** (`POST /cases/:id/follow-up`): the lab records what was agreed on a call, rescan or proceed, and the case leaves FOLLOW_UP.
- **Shipping and remakes** (`POST /cases/:id/ship`, `/cases/:id/remake`, `/cases/:id/remake/decision`): the lab ships a case, logs a crown that comes back, gets a suggested outcome from the recorded evidence, and records its own decision.
- **Dentist metrics** (`GET /doctors`, `GET /doctors/:id`): each dentist's rates, response time and estimates, computed from the case rows on every request.

On SIGTERM the API stops pg-boss, which lets active jobs finish, and disconnects from Postgres.

## Scripts

Run from the repo root with `pnpm --filter api <script>` (or `make dev-api`).

| Script | What it does |
| --- | --- |
| `start:dev` | Start with file watching |
| `build` / `start:prod` | Compile to `dist/` and run it |
| `test` | Run the vitest suite (unit and integration) |
| `lint` | oxlint with type-aware rules |
| `openapi` | Export the OpenAPI document into `packages/contracts` (use `pnpm contracts:gen` at the root) |
| `seed` | Clear case data and start the demo cases through the running API (use `make seed` at the root) |

Typecheck with `pnpm --filter api exec tsc --noEmit -p tsconfig.json`.

## Environment

Read from the repo-root `.env` (copy `.env.example`); real env vars win.

Read by `src/config.ts`:

- `DATABASE_URL`: Postgres connection string.
- `ENGINE_URL`: base URL of the engine.
- `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`: object storage the API and the engine share.
- `S3_PUBLIC_ENDPOINT`: the storage address the browser uses; presigned file URLs are signed for it.
- `PUBLIC_WEB_URL` (default `http://localhost:5173`): where the web app is served; dentist links point here.
- `AI_MODE` (`mock` by default, or `live`): set it to the engine's mode. The API records it on the stand-in Rx result it writes when extraction fails for good.

Read elsewhere:

- `PORT` (default 3000) and `HOST` (default `127.0.0.1`; there is no auth yet, so keep it on loopback), in `src/main.ts`.
- `DATABASE_URL_TEST`: database used by the tests. Its name must end in `_test`.
- `API_URL` and `FORCE_SEED`: used by the seed script (see [Seeding](../../docs/development.md#seeding)).

## Tests

The integration tests need Postgres and MinIO running (`make up`) and `DATABASE_URL_TEST` set. Migrations are applied to that database automatically before the run, and each test truncates it. The engine is not called; tests stub it.
