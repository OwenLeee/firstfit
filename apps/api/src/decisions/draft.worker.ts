import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { JobWithMetadata } from 'pg-boss';
import { Prisma } from '../generated/prisma/client.js';
import { DecisionStatus } from '../generated/prisma/enums.js';
import { CaseTransitionsService } from '../cases/case-transitions.service.js';
import { BossService } from '../jobs/boss.service.js';
import { errorCode } from '../jobs/error-text.js';
import { type DraftJobData, QUEUES } from '../jobs/queues.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isPermanentEngineError } from '../qc/engine-error.js';
import { EngineClient } from '../qc/engine.client.js';
import {
  FINDING_CASE_SELECT,
  findingContext,
  openFindings,
} from './decision-router.service.js';

/** `failed`: the engine refused the request, so the job ends without a retry. */
export type DraftHandleResult = 'skipped' | 'drafted' | 'failed';

/** The parts of a pg-boss job (fetched with includeMetadata) the worker reads. */
export type DraftJob = Pick<
  JobWithMetadata<DraftJobData>,
  'data' | 'retryCount' | 'retryLimit'
>;

export const DRAFT_UNAVAILABLE_ERROR = 'draft service unavailable';

/** Drafts tried in one job while the case's Rx confirm keeps changing under them. */
const MAX_DRAFT_ATTEMPTS = 3;

/** Writes the AI draft of the dentist message for a decision under review. */
@Injectable()
export class DraftWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger(DraftWorker.name);

  // Injected explicitly: scripts run under tsx, without decorator metadata.
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(EngineClient) private readonly engine: EngineClient,
    @Inject(BossService) private readonly boss: BossService,
    @Inject(CaseTransitionsService)
    private readonly transitions: CaseTransitionsService,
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
   * the error is then rethrown so the job itself still ends `failed`. An
   * engine 4xx would fail the same way again, so it takes that path on the
   * first attempt and the job ends `completed` with `failed`, not retried.
   */
  async processJob(job: DraftJob): Promise<DraftHandleResult> {
    try {
      return await this.handle(job.data.decisionId);
    } catch (err) {
      const permanent = isPermanentEngineError(err);
      if (permanent || job.retryCount >= job.retryLimit) {
        await this.onFinalFailure(job.data.decisionId, err);
      }
      if (permanent) return 'failed';
      throw err;
    }
  }

  /**
   * Skipped unless the decision is still DRAFTING, so a duplicate or re-sent
   * job does nothing once a draft is stored. The engine gets the run's
   * findings, less the Rx issues a technician already settled. A draft
   * written while a technician confirmed the Rx (or set the material) is not
   * stored; the decision is drafted again from what the confirm left, up to
   * MAX_DRAFT_ATTEMPTS times. After that it stays DRAFTING for the sweep.
   */
  async handle(decisionId: string): Promise<DraftHandleResult> {
    for (let attempt = 1; attempt <= MAX_DRAFT_ATTEMPTS; attempt++) {
      const result = await this.draftOnce(decisionId);
      if (result !== 'rx_changed') return result;
    }
    this.logger.warn(
      `decision ${decisionId}: the material or the Rx confirm changed during each of ${MAX_DRAFT_ATTEMPTS} drafts; left DRAFTING for the sweep`,
    );
    return 'skipped';
  }

  private async draftOnce(
    decisionId: string,
  ): Promise<DraftHandleResult | 'rx_changed'> {
    const d = await this.prisma.decision.findUnique({
      where: { id: decisionId },
      include: { case: { select: FINDING_CASE_SELECT } },
    });
    if (d?.status !== DecisionStatus.DRAFTING) return 'skipped';
    const findings = openFindings(
      await this.prisma.qcFinding.findMany({
        where: { id: { in: d.findingIds } },
        orderBy: { createdAt: 'asc' },
      }),
      d.case,
    );
    const res = await this.engine.draftMessage({
      findings: findings.map((f) => findingContext(f, d.case)),
      // The drafter writes English only for now.
      language: 'en',
    });
    // Guarded: a concurrent delivery of the same job may have stored first,
    // and a confirm meanwhile settles findings this draft still raises.
    const confirmedAt = d.case.rxExtraction?.confirmedAt ?? null;
    const { count } = await this.prisma.decision.updateMany({
      where: {
        id: decisionId,
        status: DecisionStatus.DRAFTING,
        case: {
          materialSource: d.case.materialSource,
          rxExtraction: d.case.rxExtraction ? { is: { confirmedAt } } : null,
        },
      },
      data: {
        status: DecisionStatus.DRAFT_READY,
        aiDraft: res as unknown as Prisma.InputJsonObject,
        draftError: null,
      },
    });
    if (count === 0) {
      const now = await this.prisma.decision.findUnique({
        where: { id: decisionId },
        select: {
          status: true,
          case: {
            select: {
              materialSource: true,
              rxExtraction: { select: { confirmedAt: true } },
            },
          },
        },
      });
      return now?.status === DecisionStatus.DRAFTING &&
        (now.case.materialSource !== d.case.materialSource ||
          (now.case.rxExtraction?.confirmedAt?.getTime() ?? null) !==
            (confirmedAt?.getTime() ?? null))
        ? 'rx_changed'
        : 'skipped';
    }
    await this.transitions.publishCurrentStatus(d.caseId);
    return 'drafted';
  }

  private async onFinalFailure(
    decisionId: string,
    err: unknown,
  ): Promise<void> {
    this.logger.warn(
      `drafting decision ${decisionId} failed for good; leaving it to the technician: ${errorCode(err)}`,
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
    if (d) await this.transitions.publishCurrentStatus(d.caseId);
  }
}
