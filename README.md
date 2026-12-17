# FirstFit

FirstFit checks a crown preparation for occlusal clearance while the patient is still in the chair.

A crown needs enough room between the prepared tooth and the opposing tooth. Zirconia, for example, needs about 1 mm. When the clearance is too small, the problem usually surfaces days later at the dental lab, and the fix is a rescan, a remake or a crown that is too thin. FirstFit measures the clearance from the intra-oral scan as soon as the scan arrives. It shows the result as a 3D heatmap with a pin at the tightest point, so the clinic can decide on a rescan before the patient leaves.

How it works:

- A Python engine (FastAPI, libigl) computes the signed distance from every vertex of the prepared tooth to the opposing arch. It writes the result as a GLB mesh with a per-vertex `_clearance` attribute.
- A NestJS API stores cases and runs QC as a background job (pg-boss). Each status change is recorded in a hash-chained event log, so the case history can be verified.
- A React app (Vite, React Three Fiber) lists cases and renders the heatmap. The threshold can be adjusted live.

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

No scan data is committed. Unit tests use procedural fixtures. The demo can also use one real intra-oral scan pair from the Bits2Bites dataset (CC BY-NC-SA 4.0), which you download yourself. It has a simulated crown preparation. See `data/README.md` for download steps, licence and citations.
