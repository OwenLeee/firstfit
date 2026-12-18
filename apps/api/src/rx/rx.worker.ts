import {
  Injectable,
  Inject,
  Logger,
  Optional,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { JobWithMetadata } from 'pg-boss';
import { Prisma } from '../generated/prisma/client.js';
import { CaseStatus, RxExtractionStatus } from '../generated/prisma/enums.js';
import { config } from '../config.js';
import { LiveEvents } from '../events/live-events.service.js';
import { BossService } from '../jobs/boss.service.js';
import { QUEUES, type RxJobData } from '../jobs/queues.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  EngineClient,
  type RxExtractRequest,
  type RxExtractResponse,
} from '../qc/engine.client.js';
import { QcDecider } from '../qc/qc-decider.service.js';

export type RxHandleResult = 'skipped' | 'recorded';

/** The parts of a pg-boss job (fetched with includeMetadata) the worker reads. */
export type RxJob = Pick<
  JobWithMetadata<RxJobData>,
  'data' | 'retryCount' | 'retryLimit'
>;

export const RX_UNAVAILABLE_DETAIL = 'extraction service unavailable';

/**
 * Stands in for the engine's response when the engine could not be reached on
 * the job's last attempt: nothing resolved, one material issue, so the case
 * goes to a technician unless its clearance fails every material.
 */
function unavailableResponse(): RxExtractResponse {
  const none = {
    value: null,
    source: 'none',
    evidence_span: null,
    confidence: null,
  } as const;
  return {
    status: 'failed',
    mode: config.aiMode,
    model: null,
    llm_output: null,
    dropped_fields: [],
    merge: {
      material: none,
      shade: none,
      fdi: none,
      resolved_material: null,
      candidate_materials: [],
      issues: [
        {
          type: 'rx_low_confidence',
          field: 'material',
          detail: RX_UNAVAILABLE_DETAIL,
        },
      ],
    },
    latency_ms: 0,
    input_tokens: null,
    output_tokens: null,
    attempts: 0,
    error: RX_UNAVAILABLE_DETAIL,
  };
}

/** Extracts a case's Rx through the engine, stores it, then decides the case. */
@Injectable()
export class RxWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger(RxWorker.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(EngineClient) private readonly engine: EngineClient,
    @Inject(QcDecider) private readonly decider: QcDecider,
    @Inject(BossService) private readonly boss: BossService,
    @Optional() @Inject(LiveEvents) private readonly live?: LiveEvents,
  ) {}

  // After every onModuleInit, so BossService has started pg-boss and created the queues.
  async onApplicationBootstrap(): Promise<void> {
    await this.boss.boss.work(
      QUEUES.rxExtract,
      { includeMetadata: true },
      async ([job]: JobWithMetadata<RxJobData>[]) => this.processJob(job),
    );
  }

  /**
   * pg-boss handler body. A thrown attempt is retried up to retryLimit times.
   * On the last one a FAILED extraction is stored and the case decided, so it
   * reaches a technician instead of waiting in QC_RUNNING; the error is then
   * rethrown so the job itself still ends `failed`.
   */
  async processJob(job: RxJob): Promise<RxHandleResult> {
    try {
      return await this.handle(job.data.caseId);
    } catch (err) {
      if (job.retryCount >= job.retryLimit) {
        await this.onFinalFailure(job.data.caseId, err);
      }
      throw err;
    }
  }

  /**
   * Skipped when the case has left QC_RUNNING. An extraction an earlier
   * attempt or a duplicate delivery already stored is not requested again: the
   * job goes straight to the decision. A failed decision throws, so pg-boss
   * retries the job.
   */
  async handle(caseId: string): Promise<RxHandleResult> {
    const c = await this.prisma.case.findUniqueOrThrow({
      where: { id: caseId },
      select: {
        status: true,
        rxStructured: true,
        rxNotes: true,
        toothFdi: true,
        rxExtraction: { select: { id: true } },
      },
    });
    if (c.status !== CaseStatus.QC_RUNNING) return 'skipped';

    if (!c.rxExtraction) {
      const res = await this.engine.rxExtract({
        structured: c.rxStructured as RxExtractRequest['structured'],
        notes: c.rxNotes,
        case_tooth_fdi: c.toothFdi,
      });
      await this.store(caseId, res);
    }
    await this.decider.decide(caseId);
    return 'recorded';
  }

  private async onFinalFailure(caseId: string, err: unknown): Promise<void> {
    this.logger.warn(
      `Rx extraction for case ${caseId} failed for good; handing it to a technician: ${String(err)}`,
    );
    const c = await this.prisma.case.findUnique({
      where: { id: caseId },
      select: { status: true },
    });
    // A case that already has a result (or is gone) needs no stand-in; storing
    // one would also be reused by its next rescan.
    if (c?.status !== CaseStatus.QC_RUNNING) return;
    await this.store(caseId, unavailableResponse());
    await this.decider.decide(caseId);
  }

  /** Tells open lab pages the case changed, with its current status. A failure must not fail the job. */
  private async publishUpdated(caseId: string): Promise<void> {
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

  /** Stores the response verbatim; a concurrent duplicate that stored first wins. */
  private async store(caseId: string, res: RxExtractResponse): Promise<void> {
    try {
      await this.prisma.rxExtraction.create({
        data: {
          caseId,
          status:
            res.status === 'done'
              ? RxExtractionStatus.DONE
              : RxExtractionStatus.FAILED,
          mode: res.mode,
          model: res.model,
          response: res as unknown as Prisma.InputJsonObject,
          latencyMs: res.latency_ms,
          inputTokens: res.input_tokens,
          outputTokens: res.output_tokens,
        },
      });
      await this.publishUpdated(caseId);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        return;
      }
      throw err;
    }
  }
}
