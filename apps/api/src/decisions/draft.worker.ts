import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { JobWithMetadata } from 'pg-boss';
import { Prisma } from '../generated/prisma/client.js';
import { DecisionStatus } from '../generated/prisma/enums.js';
import { LiveEvents } from '../events/live-events.service.js';
import { BossService } from '../jobs/boss.service.js';
import { type DraftJobData, QUEUES } from '../jobs/queues.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { EngineClient } from '../qc/engine.client.js';
import { findingContext, openFindings } from './decision-router.service.js';

export type DraftHandleResult = 'skipped' | 'drafted';

/** The parts of a pg-boss job (fetched with includeMetadata) the worker reads. */
export type DraftJob = Pick<
  JobWithMetadata<DraftJobData>,
  'data' | 'retryCount' | 'retryLimit'
>;

export const DRAFT_UNAVAILABLE_ERROR = 'draft service unavailable';

/** Writes the AI draft of the dentist message for a decision under review. */
@Injectable()
export class DraftWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger(DraftWorker.name);

  // Injected explicitly: scripts run under tsx, without decorator metadata.
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(EngineClient) private readonly engine: EngineClient,
    @Inject(BossService) private readonly boss: BossService,
    @Optional() @Inject(LiveEvents) private readonly live?: LiveEvents,
  ) {}

  // After every onModuleInit, so BossService has started pg-boss and created the queues.
  async onApplicationBootstrap(): Promise<void> {
    await this.boss.boss.work(
      QUEUES.messageDraft,
      { includeMetadata: true },
      async ([job]: JobWithMetadata<DraftJobData>[]) => this.processJob(job),
    );
  }

  /**
   * pg-boss handler body. A thrown attempt is retried up to retryLimit times.
   * On the last one the decision is left DRAFT_READY without a draft, so the
   * technician writes the message instead of waiting on one that never comes;
   * the error is then rethrown so the job itself still ends `failed`.
   */
  async processJob(job: DraftJob): Promise<DraftHandleResult> {
    try {
      return await this.handle(job.data.decisionId);
    } catch (err) {
      if (job.retryCount >= job.retryLimit) {
        await this.onFinalFailure(job.data.decisionId, err);
      }
      throw err;
    }
  }

  /**
   * Skipped unless the decision is still DRAFTING, so a duplicate or re-sent
   * job does nothing once a draft is stored. The engine gets the run's
   * findings, less a material Rx issue a technician already settled.
   */
  async handle(decisionId: string): Promise<DraftHandleResult> {
    const d = await this.prisma.decision.findUnique({
      where: { id: decisionId },
      include: {
        case: {
          select: { toothFdi: true, material: true, materialSource: true },
        },
      },
    });
    if (d?.status !== DecisionStatus.DRAFTING) return 'skipped';
    const findings = openFindings(
      await this.prisma.qcFinding.findMany({
        where: { id: { in: d.findingIds } },
        orderBy: { createdAt: 'asc' },
      }),
      d.case.materialSource,
    );
    const res = await this.engine.draftMessage({
      findings: findings.map((f) => findingContext(f, d.case)),
      // The drafter writes English only for now.
      language: 'en',
    });
    // Guarded: a concurrent delivery of the same job may have stored first.
    const { count } = await this.prisma.decision.updateMany({
      where: { id: decisionId, status: DecisionStatus.DRAFTING },
      data: {
        status: DecisionStatus.DRAFT_READY,
        aiDraft: res as unknown as Prisma.InputJsonObject,
        draftError: null,
      },
    });
    if (count === 0) return 'skipped';
    await this.publishDraftReady(d.caseId);
    return 'drafted';
  }

  private async onFinalFailure(
    decisionId: string,
    err: unknown,
  ): Promise<void> {
    this.logger.warn(
      `drafting decision ${decisionId} failed for good; leaving it to the technician: ${String(err)}`,
    );
    const { count } = await this.prisma.decision.updateMany({
      where: { id: decisionId, status: DecisionStatus.DRAFTING },
      data: {
        status: DecisionStatus.DRAFT_READY,
        aiDraft: Prisma.DbNull,
        draftError: DRAFT_UNAVAILABLE_ERROR,
      },
    });
    if (count === 0) return;
    const d = await this.prisma.decision.findUnique({
      where: { id: decisionId },
      select: { caseId: true },
    });
    if (d) await this.publishDraftReady(d.caseId);
  }

  /** Tells open lab pages that a decision's draft is ready. A failure here must not fail the job. */
  private async publishDraftReady(caseId: string): Promise<void> {
    if (!this.live) return;
    try {
      const c = await this.prisma.case.findUnique({
        where: { id: caseId },
        select: { status: true },
      });
      if (c) {
        this.live.publish({ type: 'case.updated', caseId, status: c.status });
      }
    } catch (err) {
      this.logger.warn(`live update for case ${caseId} failed: ${String(err)}`);
    }
  }
}
