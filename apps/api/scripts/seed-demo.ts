/**
 * Seeds demo cases and starts QC on each one.
 *
 * Reads services/engine/fixtures_out/{flagged,passed} (written by `make seed`)
 * plus any data/cases/<name>/ directory with the same layout:
 * prep.stl, opposing.stl and case.json ({ roi, toothFdi }).
 *
 * Run with tsx, which does not emit decorator metadata, so the services are
 * wired by hand instead of through Nest's injector.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import {
  CaseTransitionsService,
  type Roi,
} from '../src/cases/case-transitions.service.js';
import { CaseFileKind } from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  REFERENCE_IDS,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import { BossService } from '../src/jobs/boss.service.js';
import { QcQueue } from '../src/qc/qc.queue.js';
import { StorageService } from '../src/storage/storage.service.js';

const repoRoot = new URL('../../../', import.meta.url);
const rootEnv = new URL('.env', repoRoot);
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const ARCHES = [
  { kind: CaseFileKind.PREP_ARCH, file: 'prep.stl' },
  { kind: CaseFileKind.OPPOSING_ARCH, file: 'opposing.stl' },
] as const;

interface CaseMeta {
  roi: Roi;
  toothFdi: number;
}

async function caseDirs(): Promise<URL[]> {
  const fixtures = new URL('services/engine/fixtures_out/', repoRoot);
  const dirs = ['flagged/', 'passed/'].map((d) => new URL(d, fixtures));
  for (const dir of dirs) {
    if (!existsSync(dir)) {
      throw new Error(`${dir.pathname} is missing; run \`make seed\`.`);
    }
  }
  const dataCases = new URL('data/cases/', repoRoot);
  if (existsSync(dataCases)) {
    for (const entry of await readdir(dataCases, { withFileTypes: true })) {
      if (entry.isDirectory()) dirs.push(new URL(`${entry.name}/`, dataCases));
    }
  }
  return dirs;
}

async function main(): Promise<void> {
  const prisma = new PrismaService();
  const transitions = new CaseTransitionsService(prisma);
  const storage = new StorageService();
  const boss = new BossService();
  await boss.onModuleInit();
  const queue = new QcQueue(prisma, transitions, boss);
  try {
    await seedReferenceData(prisma);
    for (const dir of await caseDirs()) {
      const meta = JSON.parse(
        await readFile(new URL('case.json', dir), 'utf8'),
      ) as CaseMeta;
      const c = await transitions.createCase({
        labId: REFERENCE_IDS.lab,
        doctorId: REFERENCE_IDS.doctorLee,
        rxStructured: {},
        rxNotes: '',
        scanSubmittedAt: new Date(),
        toothFdi: meta.toothFdi,
        roi: meta.roi,
        actor: 'seed',
      });
      for (const { kind, file } of ARCHES) {
        const body = await readFile(new URL(file, dir));
        const storageKey = `cases/${c.id}/${file}`;
        await storage.putObject(storageKey, body, 'model/stl');
        await prisma.caseFile.create({
          data: {
            caseId: c.id,
            kind,
            storageKey,
            sha256: createHash('sha256').update(body).digest('hex'),
          },
        });
      }
      await queue.start(c.id);
      console.log(`seeded ${dir.pathname} as case ${c.id} (QC started)`);
    }
  } finally {
    await boss.onModuleDestroy();
    await prisma.$disconnect();
  }
}

await main();
