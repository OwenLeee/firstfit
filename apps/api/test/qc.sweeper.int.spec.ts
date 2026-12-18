import { CaseTransitionsService } from '../src/cases/case-transitions.service.js';
import { CaseFileKind, CaseStatus } from '../src/generated/prisma/enums.js';
import type { BossService } from '../src/jobs/boss.service.js';
import {
  REFERENCE_IDS,
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { QcQueue } from '../src/qc/qc.queue.js';
import { QC_STUCK_AFTER_MS, Sweeper } from '../src/qc/sweeper.js';

describe('Sweeper (integration)', () => {
  let prisma: PrismaService;
  let transitions: CaseTransitionsService;
  let queue: QcQueue;
  let sweeper: Sweeper;

  beforeAll(() => {
    prisma = new PrismaService();
    transitions = new CaseTransitionsService(prisma);
    const boss = { send: vi.fn() } as unknown as BossService;
    queue = new QcQueue(prisma, transitions, boss);
    sweeper = new Sweeper(prisma, boss);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetCaseData(prisma);
    await seedReferenceData(prisma);
  });

  async function runningCase(): Promise<string> {
    const c = await transitions.createCase({
      labId: REFERENCE_IDS.lab,
      doctorId: REFERENCE_IDS.doctorLee,
      rxStructured: {},
      rxNotes: '',
      scanSubmittedAt: new Date(),
      toothFdi: 36,
      roi: { center: [0, 0, 0], radius_mm: 4 },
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
    await queue.start(c.id);
    return c.id;
  }

  const load = (id: string) => prisma.case.findUniqueOrThrow({ where: { id } });

  it('marks a QC_RUNNING case older than 5 min with qcError', async () => {
    const id = await runningCase();
    const later = new Date(Date.now() + QC_STUCK_AFTER_MS + 1_000);

    await expect(sweeper.sweep(later)).resolves.toEqual({ stuckQc: 1 });

    const c = await load(id);
    expect(c.status).toBe(CaseStatus.QC_RUNNING);
    expect(c.qcError).toBe('QC did not finish; retry');
    // Already marked: a second sweep leaves it alone.
    await expect(sweeper.sweep(later)).resolves.toEqual({ stuckQc: 0 });
  });

  it('leaves a fresh run alone', async () => {
    const id = await runningCase();

    await expect(sweeper.sweep()).resolves.toEqual({ stuckQc: 0 });

    expect((await load(id)).qcError).toBeNull();
  });

  it('resend after a sweep clears qcError and re-sends the latest run', async () => {
    const id = await runningCase();
    await sweeper.sweep(new Date(Date.now() + QC_STUCK_AFTER_MS + 1_000));

    await queue.resend(id);

    expect((await load(id)).qcError).toBeNull();
  });
});
