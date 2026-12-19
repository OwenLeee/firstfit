import { randomUUID } from 'node:crypto';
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
import { ConflictException, Logger } from '@nestjs/common';
import type { EngineClient } from '../src/qc/engine.client.js';
import type { DecisionRouter } from '../src/qc/decision-router.js';
import { QcDecider } from '../src/qc/qc-decider.service.js';
import { QcQueue } from '../src/qc/qc.queue.js';
import { QcWorker } from '../src/qc/qc.worker.js';
import {
  DRAFT_STALE_AFTER_MS,
  QC_STUCK_AFTER_MS,
  ROUTE_STALE_AFTER_MS,
  Sweeper,
} from '../src/qc/sweeper.js';
import { DecisionRouterService } from '../src/decisions/decision-router.service.js';
import { QUEUES } from '../src/jobs/queues.js';
import { DecisionStatus } from '../src/generated/prisma/enums.js';

/** Leaves flagged cases where they are (these tests stop at QC_FLAGGED). */
const noRouter: DecisionRouter = {
  route: () => Promise.resolve('skipped'),
  sendDraftJob: () => Promise.resolve(null),
};

describe('Sweeper (integration)', () => {
  let prisma: PrismaService;
  let transitions: CaseTransitionsService;
  let queue: QcQueue;
  let sweeper: Sweeper;
  let worker: QcWorker;
  let router: DecisionRouterService;
  const send = vi.fn();

  beforeAll(() => {
    prisma = new PrismaService();
    transitions = new CaseTransitionsService(prisma);
    const boss = { send } as unknown as BossService;
    queue = new QcQueue(prisma, transitions, boss);
    // The real router; its engine is never reached (the flagged cases here
    // have no findings, so no policy matches and the case goes to review).
    router = new DecisionRouterService(
      prisma,
      transitions,
      {} as EngineClient,
      boss,
    );
    sweeper = new Sweeper(prisma, boss, router, transitions);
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
      new QcDecider(transitions, noRouter),
      boss,
      transitions,
    );
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetCaseData(prisma);
    await seedReferenceData(prisma);
    send.mockReset().mockResolvedValue('job-id');
  });

  afterEach(() => {
    vi.restoreAllMocks();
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

    await expect(sweeper.sweep(later)).resolves.toMatchObject({ stuckQc: 1 });

    const c = await load(id);
    expect(c.status).toBe(CaseStatus.QC_RUNNING);
    expect(c.qcError).toBe('QC did not finish; retry');
    // Already marked: a second sweep leaves it alone.
    await expect(sweeper.sweep(later)).resolves.toMatchObject({ stuckQc: 0 });
  });

  it('leaves a fresh run alone', async () => {
    const id = await runningCase();

    await expect(sweeper.sweep()).resolves.toMatchObject({ stuckQc: 0 });

    expect((await load(id)).qcError).toBeNull();
  });

  it('resend after a sweep clears qcError and re-sends the latest run', async () => {
    const id = await runningCase();
    await sweeper.sweep(new Date(Date.now() + QC_STUCK_AFTER_MS + 1_000));

    await queue.resend(id);

    expect((await load(id)).qcError).toBeNull();
  });
  it('a retried run is not marked stuck again while its job runs', async () => {
    const id = await runningCase();
    // The run started long ago and was swept as stuck.
    await prisma.qcRun.updateMany({
      where: { caseId: id },
      data: { startedAt: new Date(Date.now() - QC_STUCK_AFTER_MS - 1_000) },
    });
    await expect(sweeper.sweep()).resolves.toMatchObject({ stuckQc: 1 });

    await queue.resend(id);

    await expect(sweeper.sweep()).resolves.toMatchObject({ stuckQc: 0 });
    expect((await load(id)).qcError).toBeNull();
    // Still stuck after another full wait: marked again.
    await expect(
      sweeper.sweep(new Date(Date.now() + QC_STUCK_AFTER_MS + 1_000)),
    ).resolves.toMatchObject({ stuckQc: 1 });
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
      new Sweeper(
        staleRead,
        {} as BossService,
        router,
        transitions,
      ).markStuckQc(later),
    ).resolves.toBe(0);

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
  /** A case the QC result left in QC_FLAGGED, as if routing never ran. */
  async function flaggedCase(): Promise<string> {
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
    await prisma.qcRun.create({
      data: {
        caseId: c.id,
        attempt: 1,
        prepFileId: c.id,
        opposingFileId: c.id,
      },
    });
    await transitions.transition(c.id, CaseStatus.QC_FLAGGED, 'system', {});
    return c.id;
  }
  const draftSends = () =>
    send.mock.calls.filter(([queue]) => queue === QUEUES.messageDraft);

  it('re-routes a QC_FLAGGED case left behind', async () => {
    const id = await flaggedCase();
    const later = new Date(Date.now() + ROUTE_STALE_AFTER_MS + 1_000);

    await expect(sweeper.sweep(later)).resolves.toEqual({
      stuckQc: 0,
      rerouted: 1,
      redrafted: 0,
      expiredDecisions: 0,
    });

    const c = await prisma.case.findUniqueOrThrow({
      where: { id },
      include: { decisions: true },
    });
    expect(c.status).toBe(CaseStatus.PENDING_REVIEW);
    expect(c.decisions).toHaveLength(1);
    expect(draftSends()).toEqual([
      [
        QUEUES.messageDraft,
        { decisionId: c.decisions[0].id },
        { singletonKey: c.decisions[0].id },
      ],
    ]);
    // Routed: the next sweep has nothing to do.
    await expect(sweeper.sweep(later)).resolves.toMatchObject({
      rerouted: 0,
    });
  });

  it('leaves a fresh QC_FLAGGED case alone', async () => {
    const id = await flaggedCase();

    await expect(sweeper.sweep()).resolves.toEqual({
      stuckQc: 0,
      rerouted: 0,
      redrafted: 0,
      expiredDecisions: 0,
    });

    expect((await load(id)).status).toBe(CaseStatus.QC_FLAGGED);
  });

  it('re-sends the draft job for a stale DRAFTING decision', async () => {
    const id = await flaggedCase();
    await router.route(id);
    const d = await prisma.decision.findFirstOrThrow({ where: { caseId: id } });
    expect(d.status).toBe(DecisionStatus.DRAFTING);
    send.mockClear();

    // Still drafting but recent: the job may be on its way.
    await expect(sweeper.sweep()).resolves.toMatchObject({ redrafted: 0 });
    expect(draftSends()).toHaveLength(0);

    const later = new Date(Date.now() + DRAFT_STALE_AFTER_MS + 1_000);
    await expect(sweeper.sweep(later)).resolves.toEqual({
      stuckQc: 0,
      rerouted: 0,
      redrafted: 1,
      expiredDecisions: 0,
    });
    expect(draftSends()).toEqual([
      [QUEUES.messageDraft, { decisionId: d.id }, { singletonKey: d.id }],
    ]);

    // Drafted: nothing left to re-send.
    await prisma.decision.update({
      where: { id: d.id },
      data: { status: DecisionStatus.DRAFT_READY },
    });
    await expect(sweeper.sweep(later)).resolves.toMatchObject({
      redrafted: 0,
      expiredDecisions: 0,
    });
  });

  it('re-sends a stale DRAFTING decision that has no request time', async () => {
    const id = await flaggedCase();
    await router.route(id);
    const d = await prisma.decision.findFirstOrThrow({ where: { caseId: id } });
    // A row from before the request time was recorded: its age counts.
    await prisma.decision.update({
      where: { id: d.id },
      data: { draftRequestedAt: null },
    });
    send.mockClear();

    await expect(sweeper.sweep()).resolves.toMatchObject({ redrafted: 0 });
    const later = new Date(Date.now() + DRAFT_STALE_AFTER_MS + 1_000);
    await expect(sweeper.sweep(later)).resolves.toMatchObject({
      redrafted: 1,
    });
    expect(draftSends()).toEqual([
      [QUEUES.messageDraft, { decisionId: d.id }, { singletonKey: d.id }],
    ]);
  });

  it('does not count or re-time a draft job the queue refused', async () => {
    const id = await flaggedCase();
    await router.route(id);
    const d = await prisma.decision.findFirstOrThrow({ where: { caseId: id } });
    // A job for the decision is still queued or running.
    send.mockReset().mockResolvedValue(null);

    const later = new Date(Date.now() + DRAFT_STALE_AFTER_MS + 1_000);
    await expect(sweeper.sweep(later)).resolves.toMatchObject({
      redrafted: 0,
    });
    expect(draftSends()).toHaveLength(1);
    const after = await prisma.decision.findUniqueOrThrow({
      where: { id: d.id },
    });
    expect(after.draftRequestedAt).toEqual(d.draftRequestedAt);
  });

  it('one failing draft re-send skips neither the others nor the later passes', async () => {
    const first = await flaggedCase();
    const second = await flaggedCase();
    await router.route(first);
    await router.route(second);
    const stale = await flaggedCase();
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    let calls = 0;
    send.mockReset().mockImplementation(() => {
      calls++;
      return calls === 1
        ? Promise.reject(new Error('queue down'))
        : Promise.resolve('job-id');
    });

    const later = new Date(Date.now() + DRAFT_STALE_AFTER_MS + 1_000);
    await expect(sweeper.sweep(later)).resolves.toMatchObject({
      redrafted: 1,
      rerouted: 1,
    });
    expect((await load(stale)).status).toBe(CaseStatus.PENDING_REVIEW);
  });

  it('a pass that fails does not stop the later passes', async () => {
    const id = await flaggedCase();
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    const broken = new Sweeper(
      new Proxy(prisma, {
        get(target, prop, receiver) {
          if (prop === 'decision') {
            return {
              ...target.decision,
              findMany: () =>
                Promise.reject(new Error('read failed secret-marker-7f3a')),
            };
          }
          return Reflect.get(target, prop, receiver) as unknown;
        },
      }),
      { send } as unknown as BossService,
      router,
      transitions,
    );

    const later = new Date(Date.now() + ROUTE_STALE_AFTER_MS + 1_000);
    await expect(broken.sweep(later)).resolves.toMatchObject({
      redrafted: 0,
      rerouted: 1,
    });
    expect((await load(id)).status).toBe(CaseStatus.PENDING_REVIEW);
    expect(error).toHaveBeenCalledWith('re-sending stale drafts failed: Error');
    expect(JSON.stringify(error.mock.calls)).not.toContain(
      'secret-marker-7f3a',
    );
  });

  /** A case awaiting the dentist with a sent request whose link ends at `expiresAt`. */
  async function awaitingCase(expiresAt: Date) {
    const id = await flaggedCase();
    const run = await prisma.qcRun.findFirstOrThrow({ where: { caseId: id } });
    await transitions.transition(
      id,
      CaseStatus.AWAITING_DECISION,
      'system',
      {},
    );
    const d = await prisma.decision.create({
      data: {
        caseId: id,
        qcRunId: run.id,
        status: DecisionStatus.SENT,
        approvalMode: 'TECHNICIAN',
        findingIds: [],
        language: 'en',
        sentAt: new Date(),
        tokenHash: randomUUID(),
        tokenExpiresAt: expiresAt,
      },
    });
    return { id, decisionId: d.id };
  }

  it('expired awaiting decision moves to FOLLOW_UP', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const { id, decisionId } = await awaitingCase(expiresAt);

    // Not yet expired: left alone.
    await expect(sweeper.sweep()).resolves.toMatchObject({
      expiredDecisions: 0,
    });
    expect((await load(id)).status).toBe(CaseStatus.AWAITING_DECISION);

    const later = new Date(expiresAt.getTime() + 1_000);
    await expect(sweeper.sweep(later)).resolves.toEqual({
      stuckQc: 0,
      rerouted: 0,
      redrafted: 0,
      expiredDecisions: 1,
    });

    const c = await prisma.case.findUniqueOrThrow({
      where: { id },
      include: { events: { orderBy: { seq: 'asc' } }, decisions: true },
    });
    expect(c.status).toBe(CaseStatus.FOLLOW_UP);
    expect(c.decisions[0]!.status).toBe(DecisionStatus.EXPIRED);
    const event = c.events.at(-1)!;
    expect(event.fromStatus).toBe(CaseStatus.AWAITING_DECISION);
    expect(event.actor).toBe('system');
    expect(event.payload).toEqual({
      decision_id: decisionId,
      reason: 'expired',
    });
    // Done: a second sweep records nothing more.
    await expect(sweeper.sweep(later)).resolves.toMatchObject({
      expiredDecisions: 0,
    });
    expect(await prisma.caseEvent.count({ where: { caseId: id } })).toBe(
      c.events.length,
    );
  });

  it('does not expire a decision the dentist made meanwhile', async () => {
    const { id, decisionId } = await awaitingCase(new Date(Date.now() - 1_000));
    // The sweeper read it as SENT; by the time it holds the lock it is decided.
    await prisma.decision.update({
      where: { id: decisionId },
      data: { status: DecisionStatus.DECIDED },
    });
    const staleRead = {
      decision: {
        findMany: async () => [{ id: decisionId, caseId: id }],
      },
    } as unknown as PrismaService;

    await expect(
      new Sweeper(
        staleRead,
        {} as BossService,
        router,
        transitions,
      ).expireDecisions(new Date()),
    ).resolves.toBe(0);

    expect((await load(id)).status).toBe(CaseStatus.AWAITING_DECISION);
  });
});
