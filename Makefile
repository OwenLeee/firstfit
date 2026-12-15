.PHONY: up down test dev-engine dev-api dev-web seed

up:
	docker compose up -d

down:
	docker compose down

test:
	cd services/engine && uv run pytest
	pnpm -r test

dev-engine:
	cd services/engine && uv run uvicorn engine.main:app --reload --port 8000

dev-api:
	pnpm --filter api start:dev

dev-web:
	pnpm --filter web dev

seed:
	@echo "seed: not implemented yet"
