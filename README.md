# FirstFit

FirstFit is a geometry foundation for checking dental prep clearance. A Python engine computes the minimum clearance between a prep arch and its opposing arch and writes a heatmap GLB. A NestJS API stores cases with a hash-chained event log, runs QC jobs through pg-boss and exposes the result. A Vite React app lists cases and shows a 3D clearance heatmap with an adjustable threshold.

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
make seed         # needs engine and API running; adds 2 cases per run
make dev-web      # terminal 3, then open http://localhost:5173/lab/cases
```

## Tests

```sh
make test         # engine (pytest) and node packages; needs Postgres up
```

## Contracts

`pnpm contracts:gen` regenerates the engine and API OpenAPI documents and the typed clients. CI fails if the result differs from what is committed (`git diff --exit-code packages/contracts`).

## Data

Only procedural fixtures are used; no scan data is committed. See `data/README.md`.
