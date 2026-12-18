import type { components } from '@firstfit/contracts/engine';
import { Logger } from '@nestjs/common';
import { CaseTransitionsService } from '../src/cases/case-transitions.service.js';
import { DecisionRouterService } from '../src/decisions/decision-router.service.js';
import { DecisionsService } from '../src/decisions/decisions.service.js';
import { DraftWorker } from '../src/decisions/draft.worker.js';
import { DecisionStatus } from '../src/generated/prisma/enums.js';
import { BossService } from '../src/jobs/boss.service.js';
import { type DraftJobData, QUEUES } from '../src/jobs/queues.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import type { EngineClient } from '../src/qc/engine.client.js';
import { DRAFT_STALE_AFTER_MS, Sweeper } from '../src/qc/sweeper.js';
import {
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import {
  clearanceResponse,
  conflictRx,
  harness,
  startedCase,
} from './rx-fixtures.js';

type DraftResponse = components['schemas']['DraftResponse'];

const DRAFT: DraftResponse = {
  draft: {
    subject: 'Tooth 36: drafted',
    body: 'The scan for tooth 36 shows 0.60 mm of occlusal clearance.',
    cited_findings: [],
    options: [
      { key: 'rescan', label: 'Rescan now', consequence: 'Date unchanged.' },
    ],
  },
  guardrail: { passed: true, violations: [] },
  source: 'llm',
  mode: 'mock',
  model: 'mock',
  attempts: 1,
  latency_ms: 3,
  input_tokens: null,
  output_tokens: null,
};

const QUEUED = new Set(['created', 'retry', 'active']);

// A real pg-boss on the test database with no workers running: jobs stay
// queued until the test fetches and runs them through the draft worker.
describe('Draft jobs (integration)', () => {
  let prisma: PrismaService;
  let boss: BossService;
  let router: DecisionRouterService;
  let decisions: DecisionsService;
  let drafts: DraftWorker;
  let sweeper: Sweeper;
  const draftMessage = vi.fn();

  beforeAll(async () => {
    prisma = new PrismaService();
    boss = new BossService();
    await boss.onModuleInit();
    const transitions = new CaseTransitionsService(prisma);
    const engine = { draftMessage } as unknown as EngineClient;
    router = new DecisionRouterService(prisma, transitions, engine, boss);
    decisions = new DecisionsService(prisma, transitions, engine, router);
    drafts = new DraftWorker(prisma, engine, boss, transitions);
    sweeper = new Sweeper(prisma, boss, router, transitions);
  });

  afterAll(async () => {
    await boss.onModuleDestroy();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetCaseData(prisma);
    await seedReferenceData(prisma);
    await boss.boss.deleteAllJobs(QUEUES.messageDraft);
    draftMessage.mockReset().mockResolvedValue(DRAFT);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** A conflict case routed to review: a DRAFTING decision with its job queued. */
  async function drafting(): Promise<{ id: string; decisionId: string }> {
    const h = harness(prisma);
    const { id, qcRunId } = await startedCase(prisma, h, {
      rxStructured: { material: 'zirconia' },
      rxNotes: '#36 emax crown',
    });
    h.clearance.mockResolvedValue(clearanceResponse(0.6));
    h.rxExtract.mockResolvedValue(conflictRx());
    await h.qcWorker.handle(id, qcRunId);
    await h.rxWorker.handle(id);
    await expect(router.route(id)).resolves.toBe('review');
    const d = await prisma.decision.findFirstOrThrow({ where: { caseId: id } });
    expect(d.status).toBe(DecisionStatus.DRAFTING);
    return { id, decisionId: d.id };
  }

  const queuedJobs = async (decisionId: string) =>
    (
      await boss.boss.findJobs<DraftJobData>(QUEUES.messageDraft, {
        data: { decisionId },
      })
    ).filter((j) => QUEUED.has(j.state));

  /** Runs every queued draft job once, as the worker would. */
  async function runWorker(): Promise<number> {
    let ran = 0;
    for (;;) {
      const [job] = await boss.boss.fetch<DraftJobData>(QUEUES.messageDraft, {
        includeMetadata: true,
      });
      if (!job) return ran;
      await drafts.processJob(job);
      await boss.boss.complete(QUEUES.messageDraft, job.id);
      ran++;
    }
  }

  it('a redraft of an old decision is not re-sent by the sweep', async () => {
    const { id, decisionId } = await drafting();
    expect(await runWorker()).toBe(1);
    // A decision created well before the stale cutoff.
    await prisma.decision.update({
      where: { id: decisionId },
      data: { createdAt: new Date(Date.now() - 2 * DRAFT_STALE_AFTER_MS) },
    });
    draftMessage.mockClear();

    await decisions.redraft(id);
    await expect(sweeper.sweep()).resolves.toMatchObject({ redrafted: 0 });

    expect(await queuedJobs(decisionId)).toHaveLength(1);
    expect(await runWorker()).toBe(1);
    expect(draftMessage).toHaveBeenCalledTimes(1);
    const d = await prisma.decision.findUniqueOrThrow({
      where: { id: decisionId },
    });
    expect(d.status).toBe(DecisionStatus.DRAFT_READY);
  });

  it('sweeps with the worker stopped queue one draft job', async () => {
    const { decisionId } = await drafting();
    const later = Date.now() + DRAFT_STALE_AFTER_MS + 1_000;

    await sweeper.sweep(new Date(later));
    await sweeper.sweep(new Date(later + DRAFT_STALE_AFTER_MS + 1_000));

    expect(await queuedJobs(decisionId)).toHaveLength(1);
  });

  it('a decision still drafting after its job finished gets a new one', async () => {
    const { decisionId } = await drafting();
    // The job ran but the draft never landed (say the write was lost).
    const [job] = await boss.boss.fetch<DraftJobData>(QUEUES.messageDraft);
    await boss.boss.complete(QUEUES.messageDraft, job!.id);
    expect(await queuedJobs(decisionId)).toHaveLength(0);

    await sweeper.sweep(new Date(Date.now() + DRAFT_STALE_AFTER_MS + 1_000));

    expect(await queuedJobs(decisionId)).toHaveLength(1);
  });

  it('a drafting decision whose job is gone gets a new one', async () => {
    const { decisionId } = await drafting();
    // The job was lost (say it sat in a queue no worker reads any more).
    await boss.boss.deleteAllJobs(QUEUES.messageDraft);
    expect(await queuedJobs(decisionId)).toHaveLength(0);

    await expect(
      sweeper.sweep(new Date(Date.now() + DRAFT_STALE_AFTER_MS + 1_000)),
    ).resolves.toMatchObject({ redrafted: 1 });

    expect(await queuedJobs(decisionId)).toHaveLength(1);
    expect(await runWorker()).toBe(1);
    expect(draftMessage).toHaveBeenCalledTimes(1);
  });

  it('a redraft while the last job is still queued says so', async () => {
    const { id, decisionId } = await drafting();
    // The draft landed, but its job has not been marked finished yet.
    await prisma.decision.update({
      where: { id: decisionId },
      data: { status: DecisionStatus.DRAFT_READY },
    });
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});

    await decisions.redraft(id);

    expect(await queuedJobs(decisionId)).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(decisionId));
  });

  it('only the draft queue holds one job per key', async () => {
    expect(QUEUES.messageDraft).toBe('message.draft-single');
    const queues = await boss.boss.getQueues(Object.values(QUEUES));
    const policies = Object.fromEntries(queues.map((q) => [q.name, q.policy]));
    expect(policies).toEqual({
      [QUEUES.qcClearance]: 'standard',
      [QUEUES.rxExtract]: 'standard',
      [QUEUES.intake]: 'standard',
      [QUEUES.messageDraft]: 'exclusive',
      [QUEUES.sweep]: 'standard',
    });
  });
});
