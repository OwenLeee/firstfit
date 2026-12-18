import { CaseTransitionsService } from '../src/cases/case-transitions.service.js';
import {
  CaseFileKind,
  CaseStatus,
  FieldSource,
  Material,
} from '../src/generated/prisma/enums.js';
import type { BossService } from '../src/jobs/boss.service.js';
import {
  REFERENCE_IDS,
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import type { components } from '@firstfit/contracts/engine';
import { ConflictException } from '@nestjs/common';
import type { EngineClient } from '../src/qc/engine.client.js';
import { NoopDecisionRouter } from '../src/qc/decision-router.js';
import { QcDecider } from '../src/qc/qc-decider.service.js';
import { QcQueue } from '../src/qc/qc.queue.js';
import { QcWorker } from '../src/qc/qc.worker.js';
import { QC_STUCK_AFTER_MS, Sweeper } from '../src/qc/sweeper.js';

describe('Sweeper (integration)', () => {
  let prisma: PrismaService;
  let transitions: CaseTransitionsService;
  let queue: QcQueue;
  let sweeper: Sweeper;
  let worker: QcWorker;

  beforeAll(() => {
    prisma = new PrismaService();
    transitions = new CaseTransitionsService(prisma);
    const boss = { send: vi.fn() } as unknown as BossService;
    queue = new QcQueue(prisma, transitions, boss);
    sweeper = new Sweeper(prisma, boss);
    const response: components['schemas']['ClearanceResponse'] = {
      input_hash: 'a'.repeat(64),
      min_clearance_mm: 1.2,
      min_point: [0, 0, 0],
      roi_vertex_count: 1,
      heatmap_key: 'qc/a.glb',
      elapsed_ms: 1,
      cached: false,
      warnings: [],
    };
    const engine = {
      clearance: vi.fn().mockResolvedValue(response),
    } as unknown as EngineClient;
    worker = new QcWorker(
      prisma,
      engine,
      new QcDecider(transitions, new NoopDecisionRouter()),
      boss,
    );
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
    // A technician-set material: QC decides on clearance alone.
    await prisma.case.update({
      where: { id: c.id },
      data: {
        material: Material.ZIRCONIA,
        materialSource: FieldSource.TECHNICIAN,
      },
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
  it('a swept run that still finishes clears qcError', async () => {
    const id = await runningCase();
    await sweeper.sweep(new Date(Date.now() + QC_STUCK_AFTER_MS + 1_000));
    expect((await load(id)).qcError).toBe('QC did not finish; retry');
    const run = await prisma.qcRun.findFirstOrThrow({ where: { caseId: id } });

    await expect(worker.handle(id, run.id)).resolves.toBe('recorded');

    const c = await load(id);
    expect(c.status).toBe(CaseStatus.QC_PASSED);
    expect(c.qcError).toBeNull();
  });

  it('does not mark a case whose fresh run started after the read', async () => {
    const id = await runningCase();
    const later = new Date(Date.now() + QC_STUCK_AFTER_MS + 1_000);
    // The read saw only a stale run; by the update the case's run is fresh.
    const staleRead = {
      case: {
        findMany: async () => [{ id, qcRuns: [{ startedAt: new Date(0) }] }],
        updateMany: prisma.case.updateMany.bind(prisma.case),
      },
    } as unknown as PrismaService;
    await prisma.qcRun.updateMany({
      where: { caseId: id },
      data: { startedAt: later },
    });

    await expect(
      new Sweeper(staleRead, {} as BossService).sweep(later),
    ).resolves.toEqual({ stuckQc: 0 });

    expect((await load(id)).qcError).toBeNull();
  });

  it('resend without a run is refused and keeps qcError', async () => {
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
    await transitions.transition(c.id, CaseStatus.QC_RUNNING, 'system', {});
    await prisma.case.update({
      where: { id: c.id },
      data: { qcError: 'boom' },
    });

    await expect(queue.resend(c.id)).rejects.toBeInstanceOf(ConflictException);

    expect((await load(c.id)).qcError).toBe('boom');
  });
});
