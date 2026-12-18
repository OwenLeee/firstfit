import {
  Material,
  QcFindingType,
  Severity,
} from '../generated/prisma/enums.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/** Fixed ids so seeding is idempotent and tests can refer to the rows. */
export const REFERENCE_IDS = {
  lab: '00000000-0000-4000-8000-00000000a001',
  doctorLee: '00000000-0000-4000-8000-00000000d001',
  doctorNovak: '00000000-0000-4000-8000-00000000d002',
  policy3: '00000000-0000-4000-8000-00000000b003',
} as const;

/** Reference values for the seeded lab, not clinical advice. */
const THRESHOLDS: ReadonlyArray<[Material, number]> = [
  [Material.ZIRCONIA, 1.0],
  [Material.LITHIUM_DISILICATE, 1.5],
  [Material.PFM, 1.5],
  [Material.FULL_METAL, 1.0],
];

/** Upserts the synthetic lab, thresholds, doctors and auto-send policy. */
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
  const doctors = [
    { id: REFERENCE_IDS.doctorLee, displayName: 'Dr. A. Lee' },
    { id: REFERENCE_IDS.doctorNovak, displayName: 'Dr. M. Novak' },
  ];
  for (const d of doctors) {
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
}

/** Clears all case-side data; leaves reference tables and pg-boss alone. */
export async function resetCaseData(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "Decision", "RxExtraction", "QcFinding", "QcRun", "CaseFile", "CaseEvent", "IntakeSubmission", "Case" CASCADE',
  );
}
