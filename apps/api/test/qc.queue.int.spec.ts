import { ConflictException } from '@nestjs/common';
import {
  CaseTransitionsService,
  IllegalTransitionError,
} from '../src/cases/case-transitions.service.js';
import { CaseStatus } from '../src/generated/prisma/enums.js';
import {
  REFERENCE_IDS,
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { QC_QUEUE, QcQueue } from '../src/qc/qc.queue.js';

const ROI = {
  center: [12, 0, 0] as [number, number, number],
  radius_mm: 4.2,
};

// Uses a real pg-boss against the test database (its own `pgboss` schema).
describe('QcQueue (integration)', () => {
  let prisma: PrismaService;
  let transitions: CaseTransitionsService;
  let queue: QcQueue;

  beforeAll(async () => {
    prisma = new PrismaService();
    transitions = new CaseTransitionsService(prisma);
    queue = new QcQueue(prisma, transitions);
    await queue.onModuleInit();
  });

  afterAll(async () => {
    await queue.onModuleDestroy();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetCaseData(prisma);
    await seedReferenceData(prisma);
  });

  const newCase = () =>
    transitions.createCase({
      labId: REFERENCE_IDS.lab,
      doctorId: REFERENCE_IDS.doctorLee,
      rxStructured: {},
      rxNotes: '',
      scanSubmittedAt: new Date(),
      toothFdi: 36,
      roi: ROI,
      actor: 'tech',
    });
  const jobsFor = (caseId: string) =>
    queue.boss.findJobs(QC_QUEUE, { data: { caseId } });
  const load = (id: string) => prisma.case.findUniqueOrThrow({ where: { id } });

  it('start moves the case to QC_RUNNING, clears qcError and enqueues one job', async () => {
    const c = await newCase();
    await prisma.case.update({
      where: { id: c.id },
      data: { qcError: 'stale' },
    });

    await queue.start(c.id);

    const stored = await load(c.id);
    expect(stored.status).toBe(CaseStatus.QC_RUNNING);
    expect(stored.qcError).toBeNull();
    const jobs = await jobsFor(c.id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ retryLimit: 2, retryDelay: 5 });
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
    expect(await jobsFor(c.id)).toHaveLength(2);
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
});
