.PHONY: up down test reset dev-engine dev-api dev-web seed readme-images eval-rx eval-rx-live eval-messages eval-messages-live

# minio-init runs on its own: --wait fails when a one-shot container has already exited.
up:
	docker compose up -d --wait postgres minio
	docker compose up -d minio-init

down:
	docker compose down

test:
	cd services/engine && uv run pytest
	pnpm -r test

reset:
	pnpm --filter api exec prisma migrate reset --force
	pnpm --filter api exec tsx scripts/clear-jobs.ts

dev-engine:
	cd services/engine && uv run --env-file ../../.env uvicorn engine.main:app --reload --port 8000

dev-api:
	pnpm --filter api start:dev

dev-web:
	pnpm --filter web dev

seed:
	cd services/engine && uv run python -m engine.fixtures --gap 0.6 --out fixtures_out/flagged
	cd services/engine && uv run python -m engine.fixtures --gap 1.2 --out fixtures_out/passed
	pnpm --filter api seed

readme-images:
	pnpm --filter readme-images all

eval-rx:
	cd services/engine && uv run python -m engine.evals.rx_eval --mode mock --out engine/evals/results/rx-mock.json --check

eval-rx-live:
	cd services/engine && AI_MODE=live uv run --env-file ../../.env python -m engine.evals.rx_eval --mode live --out engine/evals/results/rx-live.json --check

eval-messages:
	cd services/engine && uv run python -m engine.evals.message_eval --mode mock --out engine/evals/results/messages-mock.json --check

eval-messages-live:
	cd services/engine && AI_MODE=live uv run --env-file ../../.env python -m engine.evals.message_eval --mode live --out engine/evals/results/messages-live.json --check
