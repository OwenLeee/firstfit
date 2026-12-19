import {
  Material,
  QcFindingType,
  Severity,
} from '../generated/prisma/enums.js';
import { LEGACY_QUEUES, QUEUES } from '../jobs/queues.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/** Fixed ids so seeding is idempotent and tests can refer to the rows. */
export const REFERENCE_IDS = {
  lab: '00000000-0000-4000-8000-00000000a001',
  doctorLee: '00000000-0000-4000-8000-00000000d001',
  doctorNovak: '00000000-0000-4000-8000-00000000d002',
  policy3: '00000000-0000-4000-8000-00000000b003',
  guaranteePolicy: '00000000-0000-4000-8000-00000000e001',
} as const;

/** The seeded lab's own dentists; every other doctor row is generated history. */
export const REFERENCE_DOCTORS: readonly { id: string; displayName: string }[] =
  [
    { id: REFERENCE_IDS.doctorLee, displayName: 'Dr. A. Lee' },
    { id: REFERENCE_IDS.doctorNovak, displayName: 'Dr. M. Novak' },
  ];

/** What the lab charges, in percent, for a remake its guarantee excludes. */
const EXCLUDED_CHARGE_RATE_PCT = 50;

/** Reference values for the seeded lab, not clinical advice. */
const THRESHOLDS: ReadonlyArray<[Material, number]> = [
  [Material.ZIRCONIA, 1.0],
  [Material.LITHIUM_DISILICATE, 1.5],
  [Material.PFM, 1.5],
  [Material.FULL_METAL, 1.0],
];

/**
 * Upserts the synthetic lab, thresholds, doctors, auto-send policy and
 * guarantee policy.
 */
export async function seedReferenceData(prisma: PrismaService): Promise<void> {
  const labId = REFERENCE_IDS.lab;
  await prisma.lab.upsert({
    where: { id: labId },
    update: { name: 'Harbour Dental Lab' },
    create: { id: labId, name: 'Harbour Dental Lab' },
  });
  for (const [material, minOcclusalMm] of THRESHOLDS) {
    await prisma.labThreshold.upsert({
      where: { labId_material: { labId, material } },
      update: { minOcclusalMm },
      create: { labId, material, minOcclusalMm },
    });
  }
  for (const d of REFERENCE_DOCTORS) {
    const data = {
      displayName: d.displayName,
      language: 'en',
      prefersCall: false,
    };
    await prisma.doctor.upsert({
      where: { id: d.id },
      update: data,
      create: { id: d.id, labId, ...data },
    });
  }
  const policy = {
    name: 'Zirconia single crown — clearance below threshold',
    findingType: QcFindingType.CLEARANCE,
    material: Material.ZIRCONIA,
    maxSeverity: Severity.HIGH,
    enabled: true,
    templateId: 'clearance-below-threshold',
    templateVersion: 1,
    language: 'en',
    approvedBy: 'M. Ortiz (lab manager)',
    approvedAt: new Date('2026-11-02T17:00:00Z'),
  };
  await prisma.autoSendPolicy.upsert({
    where: { id: REFERENCE_IDS.policy3 },
    update: policy,
    create: { id: REFERENCE_IDS.policy3, labId, number: 3, ...policy },
  });
  await prisma.guaranteePolicy.upsert({
    where: { labId },
    update: { excludedChargeRatePct: EXCLUDED_CHARGE_RATE_PCT },
    create: {
      id: REFERENCE_IDS.guaranteePolicy,
      labId,
      excludedChargeRatePct: EXCLUDED_CHARGE_RATE_PCT,
    },
  });
}

/** pg-boss's default schema, which BossService uses. */
const BOSS_SCHEMA = 'pgboss';

/**
 * Deletes the jobs still to run (queued, active or waiting for a retry) on
 * every queue the API uses, and on the old ones. Finished jobs stay as
 * history. Plain SQL, so it works without a running pg-boss (the seed script
 * has none); a database where pg-boss never started has no job table and is
 * left alone. A worker still running a deleted job finds nothing to complete.
 */
export async function clearQueuedJobs(prisma: PrismaService): Promise<void> {
  const [{ table }] = await prisma.$queryRawUnsafe<{ table: string | null }[]>(
    `SELECT to_regclass('${BOSS_SCHEMA}.job')::text AS "table"`,
  );
  if (table === null) return;
  const names = [...Object.values(QUEUES), ...LEGACY_QUEUES];
  // pg-boss's cached queue counts catch up on its next monitor pass.
  await prisma.$executeRawUnsafe(
    `DELETE FROM ${BOSS_SCHEMA}.job WHERE name = ANY($1::text[]) AND state IN ('created', 'retry', 'active')`,
    names,
  );
}

/**
 * Clears all case-side data and the jobs that would act on it; leaves
 * reference tables and pg-boss's finished jobs alone.
 */
export async function resetCaseData(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "Remake", "Decision", "RxExtraction", "QcFinding", "QcRun", "CaseFile", "CaseEvent", "IntakeSubmission", "Case" CASCADE',
  );
  await clearQueuedJobs(prisma);
}
