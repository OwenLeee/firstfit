import { CaseStatus } from '../src/generated/prisma/enums.js';
import { CaseTransitionsService } from '../src/cases/case-transitions.service.js';
import { BossService } from '../src/jobs/boss.service.js';
import { LEGACY_QUEUES, QUEUES } from '../src/jobs/queues.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  REFERENCE_IDS,
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import { resetToReferenceDoctors } from './reference-only.js';

describe('reference data (integration)', () => {
  let prisma: PrismaService;

  beforeAll(() => {
    prisma = new PrismaService();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // Also clears doctors another spec file left behind (the history's
  // dentists), so the counts below hold whatever ran before.
  beforeEach(async () => {
    await resetToReferenceDoctors(prisma);
  });

  it('seedReferenceData twice leaves 1 lab, 4 thresholds, 2 doctors, 1 policy', async () => {
    await seedReferenceData(prisma);
    await seedReferenceData(prisma);

    expect(await prisma.lab.count()).toBe(1);
    expect(await prisma.labThreshold.count()).toBe(4);
    expect(await prisma.doctor.count()).toBe(2);
    expect(await prisma.autoSendPolicy.count()).toBe(1);
    const policy = await prisma.autoSendPolicy.findFirstOrThrow();
    expect(policy).toMatchObject({
      id: REFERENCE_IDS.policy3,
      number: 3,
      findingType: 'CLEARANCE',
      material: 'ZIRCONIA',
      enabled: true,
    });
  });

  it('resetCaseData removes cases and events but keeps reference rows', async () => {
    await seedReferenceData(prisma);
    const transitions = new CaseTransitionsService(prisma);
    const c = await transitions.createCase({
      labId: REFERENCE_IDS.lab,
      doctorId: REFERENCE_IDS.doctorLee,
      toothFdi: 36,
      roi: { center: [0, 0, 0], radius_mm: 4 },
      rxStructured: {},
      rxNotes: '',
      scanSubmittedAt: new Date(),
      actor: 'tech',
    });
    expect(c.status).toBe(CaseStatus.RECEIVED);

    await resetCaseData(prisma);

    expect(await prisma.case.count()).toBe(0);
    expect(await prisma.caseEvent.count()).toBe(0);
    expect(await prisma.lab.count()).toBe(1);
    expect(await prisma.doctor.count()).toBe(2);
    expect(await prisma.autoSendPolicy.count()).toBe(1);
  });

  it('seedReferenceData twice leaves one guarantee policy at 50%', async () => {
    await seedReferenceData(prisma);
    await seedReferenceData(prisma);

    expect(await prisma.guaranteePolicy.count()).toBe(1);
    const policy = await prisma.guaranteePolicy.findFirstOrThrow();
    expect(policy).toMatchObject({
      id: REFERENCE_IDS.guaranteePolicy,
      labId: REFERENCE_IDS.lab,
      excludedChargeRatePct: 50,
    });
  });

  it('resetCaseData removes remakes and keeps the guarantee policy', async () => {
    await seedReferenceData(prisma);
    const transitions = new CaseTransitionsService(prisma);
    const c = await transitions.createCase({
      labId: REFERENCE_IDS.lab,
      doctorId: REFERENCE_IDS.doctorLee,
      toothFdi: 36,
      roi: { center: [0, 0, 0], radius_mm: 4 },
      rxStructured: {},
      rxNotes: '',
      scanSubmittedAt: new Date(),
      actor: 'tech',
    });
    await prisma.remake.create({
      data: {
        caseId: c.id,
        reason: 'SHADE',
        requestedOn: new Date('2026-12-18'),
        loggedBy: 'tech',
        loggedAt: new Date(),
        suggestion: 'OUTSIDE_GUARANTEE',
        suggestionBasis: {},
      },
    });

    await resetCaseData(prisma);

    expect(await prisma.remake.count()).toBe(0);
    expect(await prisma.case.count()).toBe(0);
    expect(await prisma.guaranteePolicy.count()).toBe(1);
  });

  describe('with pg-boss running', () => {
    let boss: BossService;
    // Every queue the app uses, plus the old draft queue an existing
    // database may still have.
    const names = [...Object.values(QUEUES), ...LEGACY_QUEUES];

    beforeAll(async () => {
      boss = new BossService();
      await boss.onModuleInit();
      for (const name of LEGACY_QUEUES) await boss.boss.createQueue(name);
    });

    afterAll(async () => {
      await boss.onModuleDestroy();
    });

    const openJobs = async (name: string) =>
      (await boss.boss.findJobs(name)).filter((j) =>
        ['created', 'retry', 'active'].includes(j.state),
      );

    it('resetCaseData clears queued, active and retrying jobs on every queue', async () => {
      for (const name of names) {
        await boss.boss.send(name, { caseId: 'stale' }, { singletonKey: 'a' });
      }
      // One job per queue is picked up, so it is active; one of those fails
      // and waits for its retry.
      for (const name of names) {
        await boss.boss.send(
          name,
          { caseId: 'stale-2' },
          { singletonKey: 'b' },
        );
      }
      const [active] = await boss.boss.fetch(QUEUES.rxExtract);
      await boss.boss.fetch(QUEUES.qcClearance);
      await boss.boss.fail(QUEUES.rxExtract, active.id, { error: 'x' });
      const states = new Set<string>();
      for (const name of names) {
        for (const j of await openJobs(name)) states.add(j.state);
      }
      expect([...states].sort()).toEqual(['active', 'created', 'retry']);

      await resetCaseData(prisma);

      for (const name of names) {
        expect(await openJobs(name)).toEqual([]);
      }
    });
  });
});
