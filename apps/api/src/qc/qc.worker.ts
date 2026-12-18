import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import type { JobWithMetadata } from 'pg-boss';
import {
  CaseTransitionsService,
  IllegalTransitionError,
  type Roi,
} from '../cases/case-transitions.service.js';
import { DEFAULT_THRESHOLD_MM } from '../config.js';
import {
  CaseFileKind,
  CaseStatus,
  QcFindingType,
  Severity,
} from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { EngineClient } from './engine.client.js';
import { QC_QUEUE, QcQueue, type QcJobData } from './qc.queue.js';

export type QcOutcome = 'skipped' | 'passed' | 'flagged';

/** The parts of a pg-boss job (fetched with includeMetadata) the worker reads. */
export type QcJob = Pick<
  JobWithMetadata<QcJobData>,
  'data' | 'retryCount' | 'retryLimit'
>;

/** Runs clearance QC for a case and records the result through a transition. */
@Injectable()
export class QcWorker implements OnApplicationBootstrap {
  constructor(
    private readonly prisma: PrismaService,
    private readonly transitions: CaseTransitionsService,
    private readonly engine: EngineClient,
    private readonly queue: QcQueue,
  ) {}

  // After every onModuleInit, so QcQueue has started pg-boss and created the queue.
  async onApplicationBootstrap(): Promise<void> {
    await this.queue.boss.work(
      QC_QUEUE,
      { includeMetadata: true },
      async ([job]: JobWithMetadata<QcJobData>[]) => this.processJob(job),
    );
  }

  /**
   * pg-boss handler body. pg-boss is at-least-once and retries a thrown job
   * up to retryLimit times; retryCount is 0 on the first attempt, so the
   * attempt with retryCount >= retryLimit is the last one. On that attempt the
   * error is recorded on the case before rethrowing, so the job still ends
   * `failed` in pg-boss and the case shows a retry instead of hanging.
   */
  async processJob(job: QcJob): Promise<QcOutcome> {
    try {
      return await this.handle(job.data.caseId);
    } catch (err) {
      if (job.retryCount >= job.retryLimit) {
        await this.onFinalFailure(
          job.data.caseId,
          err instanceof Error ? err.message : String(err),
        );
      }
      throw err;
    }
  }

  async handle(caseId: string): Promise<QcOutcome> {
    const c = await this.prisma.case.findUniqueOrThrow({
      where: { id: caseId },
      include: { files: true },
    });
    if (c.status !== CaseStatus.QC_RUNNING) return 'skipped';

    const fileOf = (kind: CaseFileKind) => {
      const file = c.files.find((f) => f.kind === kind);
      if (!file) throw new Error(`Case ${caseId} has no ${kind} file`);
      return file;
    };
    const keyOf = (kind: CaseFileKind) => fileOf(kind).storageKey;
    const res = await this.engine.clearance({
      prep_key: keyOf(CaseFileKind.PREP_ARCH),
      opposing_key: keyOf(CaseFileKind.OPPOSING_ARCH),
      roi: c.roi as unknown as Roi,
    });

    const threshold = c.thresholdMm ?? DEFAULT_THRESHOLD_MM;
    const flagged = res.min_clearance_mm < threshold;
    const payload = {
      input_hash: res.input_hash,
      min_clearance_mm: res.min_clearance_mm,
      threshold_mm: threshold,
      engine_elapsed_ms: res.elapsed_ms,
      warnings: res.warnings,
    };

    try {
      await this.transitions.transition(
        caseId,
        flagged ? CaseStatus.QC_FLAGGED : CaseStatus.QC_PASSED,
        'system',
        payload,
        async (tx) => {
          const heatmap = await tx.caseFile.create({
            data: {
              caseId,
              kind: CaseFileKind.HEATMAP,
              storageKey: res.heatmap_key,
              // The engine stores the heatmap content-addressed by input_hash
              // and does not return a digest of the GLB bytes, so the input
              // hash is the identity recorded here.
              sha256: res.input_hash,
            },
          });
          const attempt = (await tx.qcRun.count({ where: { caseId } })) + 1;
          const run = await tx.qcRun.create({
            data: {
              caseId,
              attempt,
              prepFileId: fileOf(CaseFileKind.PREP_ARCH).id,
              opposingFileId: fileOf(CaseFileKind.OPPOSING_ARCH).id,
              clearanceDoneAt: new Date(),
              minClearanceMm: res.min_clearance_mm,
              minPoint: res.min_point,
              inputHash: res.input_hash,
              heatmapFileId: heatmap.id,
              warnings: res.warnings,
              engineElapsedMs: res.elapsed_ms,
            },
          });
          if (!flagged) return;
          await tx.qcFinding.create({
            data: {
              caseId,
              qcRunId: run.id,
              type: QcFindingType.CLEARANCE,
              measuredMm: res.min_clearance_mm,
              thresholdMm: threshold,
              location: { point: res.min_point },
              severity:
                res.min_clearance_mm < 0.5 * threshold
                  ? Severity.HIGH
                  : Severity.MEDIUM,
            },
          });
        },
      );
    } catch (err) {
      // A concurrent duplicate delivery already recorded the result.
      if (err instanceof IllegalTransitionError) return 'skipped';
      throw err;
    }
    return flagged ? 'flagged' : 'passed';
  }

  /**
   * Called on the last failed attempt: the case stays QC_RUNNING with the error
   * shown. Guarded on QC_RUNNING so a case that already reached a result is not
   * given a dead-end error, and a deleted case is a no-op rather than P2025.
   */
  async onFinalFailure(caseId: string, error: string): Promise<void> {
    await this.prisma.case.updateMany({
      where: { id: caseId, status: CaseStatus.QC_RUNNING },
      data: { qcError: error },
    });
  }
}
