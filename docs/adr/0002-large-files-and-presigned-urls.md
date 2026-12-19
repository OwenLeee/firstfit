# 0002. Large files in object storage, read through presigned URLs

## Status

Accepted

## Context

An intra-oral scan is a pair of meshes (STL), and the clearance result is another mesh (GLB) with a value per vertex. These files are large next to everything else a case holds. Passing them through the API would tie up API memory and connections for every page that shows a heatmap. The engine needs to read the same files to measure them.

## Decision

- **Files live in S3-compatible storage**, MinIO in development, in one bucket the API and the engine share (`apps/api/src/storage/storage.service.ts`, `services/engine/engine/storage.py`). The database keeps only a `CaseFile` row per file: its kind, its storage key and its SHA-256.
- **Browsers read files directly from storage** through presigned GET URLs. `presignGet` signs for 15 minutes by default. The URLs are signed against `S3_PUBLIC_ENDPOINT`, because the signature covers the host the browser calls. The case detail and the dentist page both get their URLs from `runFiles` (`apps/api/src/cases/run-files.ts`), which also picks the files of the QC run being shown, not just the newest files.
- **The engine reads and writes storage itself.** The API sends it storage keys, never file contents. The engine writes the heatmap under `qc/<input hash>.glb`, so the same inputs give the same key (ADR 0003).
- **Upload is simulated today.** The portal simulator does not upload anything. `make seed` puts two scan sets in the bucket under `scenarios/`. The intake job copies the chosen set to `cases/<caseId>/<submissionId>/`, hashing each file as it goes, and records the `CaseFile` rows (`apps/api/src/intake/intake.worker.ts`). The copy lands on the same key on every retry, and the rows are inserted once.

## How uploads move to direct-to-storage

A real portal would ask the API for a presigned PUT URL per file, upload to storage directly, then tell the API the upload is done. The API would check the object exists, compute or verify its hash, and queue the same intake job as today. The intake job already works from storage keys, so the rest of the pipeline stays as it is.

## Consequences

- The API never streams mesh bytes to a browser. The browser fetches them from storage. Each API response signs its URLs again, so the web app keeps the previous URL while the file id is unchanged and does not reload the same mesh (`apps/web/src/viewer/stable-url.ts`).
- Anyone holding a presigned URL can read that object until it expires. The keys under `cases/` contain the case id, so they must become opaque before any deployment. The README lists this under Limits.
- The development bucket and its credentials are local only: Docker publishes MinIO on loopback.

## Alternatives considered

- **Serve files through the API.** Simpler access control, but every heatmap view would pass megabytes through the API process.
- **Store meshes in Postgres.** One store to back up, but large binary values in the transactional database, and the engine would need database access too.
- **Public bucket.** No signing, but anyone who learns a key could read the scan.
