/**
 * Resets case data, seeds reference data, uploads the two scenario scan sets
 * and starts both demo scenarios through the running API.
 *
 * Scenario scans come from data/cases/b2b-flagged and b2b-passed when present,
 * otherwise from services/engine/fixtures_out/{flagged,passed} (written by
 * `make seed`). Each directory holds prep.stl, opposing.stl and case.json.
 * Running this twice leaves exactly two cases.
 *
 * Environment: DATABASE_URL and the S3_* settings (read from the root .env
 * unless already set) and API_URL (default http://127.0.0.1:3000).
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import { StorageService } from '../src/storage/storage.service.js';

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
  { prefix: 'scenarios/flagged/', real: 'b2b-flagged', fixture: 'flagged' },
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

async function main(): Promise<void> {
  const apiUrl = (process.env.API_URL ?? 'http://127.0.0.1:3000').replace(
    /\/+$/,
    '',
  );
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
  } finally {
    await prisma.$disconnect();
  }
  for (const scenario of SCENARIOS) await startScenario(apiUrl, scenario);
}

await main();
