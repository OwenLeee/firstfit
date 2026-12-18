import { ConflictException } from '@nestjs/common';
import {
  CaseTransitionsService,
  IllegalTransitionError,
} from '../src/cases/case-transitions.service.js';
import { CaseFileKind, CaseStatus } from '../src/generated/prisma/enums.js';
import {
  REFERENCE_IDS,
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { BossService } from '../src/jobs/boss.service.js';
import { QUEUES } from '../src/jobs/queues.js';
import { QcQueue } from '../src/qc/qc.queue.js';

const ROI = {
  center: [12, 0, 0] as [number, number, number],
  radius_mm: 4.2,
};

// Uses a real pg-boss against the test database (its own `pgboss` schema).
describe('QcQueue (integration)', () => {
  let prisma: PrismaService;
  let transitions: CaseTransitionsService;
  let boss: BossService;
  let queue: QcQueue;

  beforeAll(async () => {
    prisma = new PrismaService();
    transitions = new CaseTransitionsService(prisma);
    boss = new BossService();
    await boss.onModuleInit();
    queue = new QcQueue(prisma, transitions, boss);
  });

  afterAll(async () => {
    await boss.onModuleDestroy();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetCaseData(prisma);
    await seedReferenceData(prisma);
  });

  async function newCase() {
    const c = await transitions.createCase({
      labId: REFERENCE_IDS.lab,
      doctorId: REFERENCE_IDS.doctorLee,
      rxStructured: {},
      rxNotes: '',
      scanSubmittedAt: new Date(),
      toothFdi: 36,
      roi: ROI,
      actor: 'tech',
    });
    await prisma.caseFile.createMany({
      data: [
        {
          caseId: c.id,
          kind: CaseFileKind.PREP_ARCH,
          storageKey: 'p',
          sha256: 'x',
        },
        {
          caseId: c.id,
          kind: CaseFileKind.OPPOSING_ARCH,
          storageKey: 'o',
          sha256: 'y',
        },
      ],
    });
    return c;
  }
  const jobsFor = (caseId: string) =>
    boss.boss.findJobs(QUEUES.qcClearance, { data: { caseId } });
  const load = (id: string) => prisma.case.findUniqueOrThrow({ where: { id } });

  it('start moves the case to QC_RUNNING, clears qcError and enqueues one job', async () => {
    const c = await newCase();
    await prisma.case.update({
      where: { id: c.id },
      data: { qcError: 'stale' },
    });

    const { qcRunId } = await queue.start(c.id);

    const stored = await load(c.id);
    expect(stored.status).toBe(CaseStatus.QC_RUNNING);
    expect(stored.qcError).toBeNull();
    const jobs = await jobsFor(c.id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      data: { caseId: c.id, qcRunId },
      retryLimit: 2,
      retryDelay: 5,
    });
  });

  it('start from an illegal status throws and enqueues nothing', async () => {
    const c = await newCase();
    await queue.start(c.id);

    await expect(queue.start(c.id)).rejects.toBeInstanceOf(
      IllegalTransitionError,
    );
    expect(await jobsFor(c.id)).toHaveLength(1);
  });

  it('resend clears qcError and enqueues again without a transition', async () => {
    const c = await newCase();
    await queue.start(c.id);
    await prisma.case.update({
      where: { id: c.id },
      data: { qcError: 'engine timeout' },
    });
    const eventsBefore = await prisma.caseEvent.count({
      where: { caseId: c.id },
    });

    await queue.resend(c.id);

    const stored = await load(c.id);
    expect(stored.status).toBe(CaseStatus.QC_RUNNING);
    expect(stored.qcError).toBeNull();
    const jobs = await jobsFor(c.id);
    expect(jobs).toHaveLength(2);
    expect(
      new Set(jobs.map((j) => (j.data as { qcRunId: string }).qcRunId)).size,
    ).toBe(1);
    expect(await prisma.caseEvent.count({ where: { caseId: c.id } })).toBe(
      eventsBefore,
    );
  });

  it('resend is rejected unless the case is QC_RUNNING with qcError set', async () => {
    const c = await newCase();
    await queue.start(c.id);

    await expect(queue.resend(c.id)).rejects.toBeInstanceOf(ConflictException);
    expect(await jobsFor(c.id)).toHaveLength(1);
  });
  it('start refuses a case without both arches and enqueues nothing', async () => {
    const c = await transitions.createCase({
      labId: REFERENCE_IDS.lab,
      doctorId: REFERENCE_IDS.doctorLee,
      rxStructured: {},
      rxNotes: '',
      scanSubmittedAt: new Date(),
      toothFdi: 36,
      roi: ROI,
      actor: 'tech',
    });

    await expect(queue.start(c.id)).rejects.toThrow(/PREP_ARCH/);

    expect((await load(c.id)).status).toBe(CaseStatus.RECEIVED);
    expect(await jobsFor(c.id)).toHaveLength(0);
  });

  it('creates every queue and schedules the sweep', async () => {
    for (const name of Object.values(QUEUES)) {
      expect(await boss.boss.getQueue(name)).not.toBeNull();
    }
    const schedules = await boss.boss.getSchedules(QUEUES.sweep);
    expect(schedules.map((s) => s.cron)).toEqual(['* * * * *']);
  });
});
