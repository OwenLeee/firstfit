import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { JobWithMetadata } from 'pg-boss';
import {
  CaseTransitionsService,
  type Roi,
} from '../cases/case-transitions.service.js';
import type { QcRun } from '../generated/prisma/client.js';
import { CaseFileKind, CaseStatus } from '../generated/prisma/enums.js';
import { BossService } from '../jobs/boss.service.js';
import { QUEUES, type QcJobData } from '../jobs/queues.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { errorCode } from '../jobs/error-text.js';
import { EngineError, isPermanentEngineError } from './engine-error.js';
import { EngineClient } from './engine.client.js';
import { QcDecider } from './qc-decider.service.js';

/** Shown for a failure that is not an engine response, whose message is not kept. */
export const QC_FAILED_ERROR = 'QC could not be completed; retry';

/** `failed`: the engine refused the request, so the job ends without a retry. */
export type QcHandleResult = 'skipped' | 'recorded' | 'failed';

/** The parts of a pg-boss job (fetched with includeMetadata) the worker reads. */
export type QcJob = Pick<
  JobWithMetadata<QcJobData>,
  'data' | 'retryCount' | 'retryLimit'
>;

/** Measures clearance for a QC run, saves it on the run, then decides the case. */
@Injectable()
export class QcWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger(QcWorker.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: EngineClient,
    private readonly decider: QcDecider,
    private readonly boss: BossService,
    private readonly transitions: CaseTransitionsService,
  ) {}

  // After every onModuleInit, so BossService has started pg-boss and created the queues.
  async onApplicationBootstrap(): Promise<void> {
    await this.boss.boss.work(
      QUEUES.qcClearance,
      { includeMetadata: true },
      async ([job]: JobWithMetadata<QcJobData>[]) => this.processJob(job),
    );
  }

  /**
   * pg-boss handler body. pg-boss is at-least-once and retries a thrown job
   * up to retryLimit times; retryCount is 0 on the first attempt, so the
   * attempt with retryCount >= retryLimit is the last one. On that attempt the
   * error is recorded on the case before rethrowing, so the job still ends
   * `failed` in pg-boss and the case shows a retry instead of hanging. An
   * engine 4xx would fail the same way again, so it takes that path on the
   * first attempt and the job ends `completed` with `failed`, not retried.
   */
  async processJob(job: QcJob): Promise<QcHandleResult> {
    try {
      return await this.handle(job.data.caseId, job.data.qcRunId);
    } catch (err) {
      const permanent = isPermanentEngineError(err);
      if (permanent || job.retryCount >= job.retryLimit) {
        this.logger.error(
          `QC for case ${job.data.caseId} failed: ${errorCode(err)}`,
        );
        // An engine error's message is already reduced to its status.
        await this.onFinalFailure(
          job.data.caseId,
          err instanceof EngineError ? err.message : QC_FAILED_ERROR,
        );
      }
      if (permanent) return 'failed';
      throw err;
    }
  }

  /**
   * Skipped when the case has left QC_RUNNING or `qcRunId` is not its latest
   * run. A run whose clearance an earlier attempt already saved goes straight
   * to the decision without calling the engine again. A failed decision
   * throws, so pg-boss retries the job.
   */
  async handle(caseId: string, qcRunId: string): Promise<QcHandleResult> {
    const c = await this.prisma.case.findUniqueOrThrow({
      where: { id: caseId },
      select: { status: true, roi: true },
    });
    if (c.status !== CaseStatus.QC_RUNNING) return 'skipped';
    const run = await this.prisma.qcRun.findFirst({
      where: { caseId },
      orderBy: { attempt: 'desc' },
    });
    if (run?.id !== qcRunId) return 'skipped';

    if (!run.clearanceDoneAt) {
      await this.measure(caseId, run, c.roi as unknown as Roi);
    }
    await this.decider.decide(caseId);
    return 'recorded';
  }

  private async measure(
    caseId: string,
    run: Pick<QcRun, 'id' | 'prepFileId' | 'opposingFileId'>,
    roi: Roi,
  ): Promise<void> {
    const qcRunId = run.id;
    const keyOf = async (id: string) =>
      (
        await this.prisma.caseFile.findUniqueOrThrow({
          where: { id },
          select: { storageKey: true },
        })
      ).storageKey;
    const res = await this.engine.clearance({
      prep_key: await keyOf(run.prepFileId),
      opposing_key: await keyOf(run.opposingFileId),
      roi,
    });

    await this.prisma.$transaction(async (tx) => {
      // Serialises concurrent deliveries of the same job: the first one saves.
      await tx.$queryRaw`SELECT id FROM "QcRun" WHERE id = ${qcRunId}::uuid FOR UPDATE`;
      const current = await tx.qcRun.findUniqueOrThrow({
        where: { id: qcRunId },
        select: { clearanceDoneAt: true },
      });
      if (current.clearanceDoneAt) return;
      // The engine stores the heatmap content-addressed by input_hash and does
      // not return a digest of the GLB bytes, so the input hash is the identity
      // recorded here. A rescan with identical meshes reuses the file row.
      const heatmap = await tx.caseFile.upsert({
        where: {
          caseId_storageKey: { caseId, storageKey: res.heatmap_key },
        },
        update: {},
        create: {
          caseId,
          kind: CaseFileKind.HEATMAP,
          storageKey: res.heatmap_key,
          sha256: res.input_hash,
        },
      });
      await tx.qcRun.update({
        where: { id: qcRunId },
        data: {
          clearanceDoneAt: new Date(),
          minClearanceMm: res.min_clearance_mm,
          minPoint: res.min_point,
          inputHash: res.input_hash,
          heatmapFileId: heatmap.id,
          warnings: res.warnings,
          engineElapsedMs: res.elapsed_ms,
        },
      });
    });
  }

  /**
   * Called on the last failed attempt: the case stays QC_RUNNING with the error
   * shown. Guarded on QC_RUNNING so a case that already reached a result is not
   * given a dead-end error, and a deleted case is a no-op rather than P2025.
   */
  async onFinalFailure(caseId: string, error: string): Promise<void> {
    const { count } = await this.prisma.case.updateMany({
      where: { id: caseId, status: CaseStatus.QC_RUNNING },
      data: { qcError: error },
    });
    if (count > 0) await this.transitions.publishCurrentStatus(caseId);
  }
}
