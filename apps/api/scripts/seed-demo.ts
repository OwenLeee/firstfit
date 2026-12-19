/**
 * Resets case data, seeds reference data, uploads the two scenario scan sets,
 * writes about 2,000 synthetic history cases and one shipped case on the
 * flagged real scan, then starts both scenarios through the running API.
 *
 * Scenario scans come from data/cases/b2b-flagged and b2b-passed when present,
 * otherwise from services/engine/fixtures_out/{flagged,passed} (written by
 * `make seed`). Each directory holds prep.stl, opposing.stl and case.json.
 * Running this twice gives the same cases: the history (fixed seed, dated
 * back from now), the shipped walkthrough case and the two scenario cases.
 *
 * Environment: DATABASE_URL, ENGINE_URL and the S3_* settings (read from the
 * root .env unless already set) and API_URL (default http://127.0.0.1:3000).
 *
 * Because it wipes case data, it refuses a database that is not on localhost
 * or 127.0.0.1 unless FORCE_SEED=1 is set, and it checks that the API and the
 * engine answer before touching anything.
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { config } from '../src/config.js';
import { generateHistory } from '../src/history/generate-history.js';
import {
  FLAGGED_SCAN_PREFIX,
  seedRemakeWalkthroughCase,
} from '../src/history/remake-walkthrough-case.js';
import { writeHistory } from '../src/history/write-history.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { EngineClient } from '../src/qc/engine.client.js';
import {
  REFERENCE_IDS,
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import { StorageService } from '../src/storage/storage.service.js';
import { requireLocalDatabase } from './local-database.js';

const repoRoot = new URL('../../../', import.meta.url);
const rootEnv = new URL('.env', repoRoot);
// loadEnvFile keeps variables that are already set, so exported overrides win.
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const FILES = [
  { name: 'prep.stl', type: 'model/stl' },
  { name: 'opposing.stl', type: 'model/stl' },
  { name: 'case.json', type: 'application/json' },
] as const;

const SCAN_SETS = [
  { prefix: FLAGGED_SCAN_PREFIX, real: 'b2b-flagged', fixture: 'flagged' },
  { prefix: 'scenarios/passed/', real: 'b2b-passed', fixture: 'passed' },
] as const;

const SCENARIOS = ['fcz-auto', 'rx-conflict'] as const;

function sourceDir(real: string, fixture: string): URL {
  const realDir = new URL(`data/cases/${real}/`, repoRoot);
  if (existsSync(realDir)) return realDir;
  const fixtureDir = new URL(
    `services/engine/fixtures_out/${fixture}/`,
    repoRoot,
  );
  if (existsSync(fixtureDir)) return fixtureDir;
  throw new Error(
    `No scan files for "${fixture}": expected ${realDir.pathname} or ${fixtureDir.pathname}. Run \`make seed\`.`,
  );
}

async function startScenario(apiUrl: string, scenario: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${apiUrl}/intake/simulate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scenario }),
    });
  } catch {
    throw new Error(
      `The API is not reachable at ${apiUrl}. Start it with \`make dev-api\` and run \`make seed\` again.`,
    );
  }
  if (!res.ok) {
    throw new Error(
      `POST ${apiUrl}/intake/simulate (${scenario}) failed: ${res.status} ${await res.text()}`,
    );
  }
  console.log(`started scenario ${scenario}`);
}

/** Stops before any data is touched when the API does not answer. */
async function requireApi(apiUrl: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`${apiUrl}/intake/scenarios`);
  } catch {
    throw new Error(
      `The API is not reachable at ${apiUrl}. Start it with \`make dev-api\` and run \`make seed\` again. No data was changed.`,
    );
  }
  if (!res.ok) {
    throw new Error(
      `GET ${apiUrl}/intake/scenarios failed: ${res.status}. No data was changed.`,
    );
  }
}

/** Stops before any data is touched when the engine does not answer. */
async function requireEngine(): Promise<void> {
  const engineUrl = config.engineUrl.replace(/\/+$/, '');
  let res: Response;
  try {
    res = await fetch(`${engineUrl}/health`);
  } catch {
    throw new Error(
      `The engine is not reachable at ${engineUrl}. Start it with \`make dev-engine\` and run \`make seed\` again. No data was changed.`,
    );
  }
  if (!res.ok) {
    throw new Error(
      `GET ${engineUrl}/health failed: ${res.status}. No data was changed.`,
    );
  }
}

async function main(): Promise<void> {
  const apiUrl = (process.env.API_URL ?? 'http://127.0.0.1:3000').replace(
    /\/+$/,
    '',
  );
  requireLocalDatabase({
    action: 'seed',
    target: 'seed this database',
    why: 'Seeding deletes all case data.',
  });
  await requireApi(apiUrl);
  await requireEngine();
  const prisma = new PrismaService();
  try {
    await prisma.$connect();
    await resetCaseData(prisma);
    await seedReferenceData(prisma);
    const storage = new StorageService();
    for (const set of SCAN_SETS) {
      const dir = sourceDir(set.real, set.fixture);
      for (const file of FILES) {
        const body = await readFile(new URL(file.name, dir));
        await storage.putObject(set.prefix + file.name, body, file.type);
      }
      console.log(`uploaded ${set.prefix} from ${dir.pathname}`);
    }
    const anchor = new Date();
    let started = performance.now();
    const written = await writeHistory(
      prisma,
      generateHistory({ anchor, labId: REFERENCE_IDS.lab }),
    );
    console.log(
      `wrote ${written.cases} synthetic history cases (${written.events} events) in ${Math.round(performance.now() - started)} ms`,
    );
    started = performance.now();
    await seedRemakeWalkthroughCase({
      prisma,
      storage,
      engine: new EngineClient(),
      anchor,
    });
    console.log(
      `seeded the shipped walkthrough case in ${Math.round(performance.now() - started)} ms`,
    );
  } finally {
    await prisma.$disconnect();
  }
  for (const scenario of SCENARIOS) await startScenario(apiUrl, scenario);
}

await main();
