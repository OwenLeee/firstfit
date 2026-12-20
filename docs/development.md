# Development notes

## Seeding

`make seed` clears all case data in the database named by `DATABASE_URL`, writes about 2,000 synthetic shipped cases (see [Synthetic history](./synthetic-history.md)) and one shipped case on the flagged real scan, then starts the `fcz-auto` and `rx-conflict` scenarios through the API at `API_URL`. Running it again gives the same 2,003 cases, with the history dated back from the time of the run. It refuses a database that is not on `localhost` or `127.0.0.1` unless `FORCE_SEED=1` is set, and stops without changing anything when the API or the engine is not running (the engine measures the shipped case's scan). It uses the scans in `data/cases/b2b-flagged` and `data/cases/b2b-passed` when present, otherwise procedural scans.

A database created before the latest migration needs `make reset` once: the migration adds required columns.

## AI mode

`AI_MODE=mock` (the default in `.env.example`) uses deterministic stand-ins for Rx extraction and message drafting, so everything runs offline. To run against the model, set `AI_MODE=live` and provide credentials:

```sh
ant auth login   # or set ANTHROPIC_API_KEY
```

## Tests

```sh
make test         # engine (pytest) and node packages; needs Postgres up
```

## Contracts

`pnpm contracts:gen` regenerates the engine and API OpenAPI documents and the typed clients. CI fails if the result differs from what is committed (`git diff --exit-code packages/contracts`).

## README images

The images in `docs/readme/` are made by the `tools/readme-images` package from the running app on a freshly seeded throwaway database. `make readme-images` walks the app, renders the pictures and the overview GIF, and replaces the images in `docs/readme/` only when every file is present and within its size budget; it refuses a database that is not freshly seeded, so seed before each run. What it needs, what it refuses and when to rerun it are in [tools/readme-images/README.md](../tools/readme-images/README.md).
