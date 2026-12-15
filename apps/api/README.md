# FirstFit API

NestJS service that owns cases: a hash-chained event log, a case state machine, file storage (S3/MinIO) and the QC clearance job. QC runs through pg-boss and calls the Python engine over HTTP.

## Scripts

Run from the repo root with `pnpm --filter api <script>` (or `make dev-api`).

| Script | What it does |
| --- | --- |
| `start:dev` | Start with file watching |
| `build` / `start:prod` | Compile to `dist/` and run it |
| `test` | Run the vitest suite (unit and integration) |
| `lint` | oxlint with type-aware rules |
| `openapi` | Export the OpenAPI document into `packages/contracts` (use `pnpm contracts:gen` at the root) |
| `seed` | Create demo cases from fixtures (use `make seed` at the root) |

## Environment

Read from the repo-root `.env` (copy `.env.example`); real env vars win.

- `DATABASE_URL`: Postgres connection string.
- `DATABASE_URL_TEST`: database used by the tests. Its name must end in `_test`.
- `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`: object storage.
- `ENGINE_URL`: base URL of the engine.
- `PORT` (default 3000) and `HOST` (default `127.0.0.1`; there is no auth yet, so keep it on loopback).

## Tests

The integration tests need Postgres running (`make up`) and `DATABASE_URL_TEST` set. Migrations are applied to that database automatically before the run.
