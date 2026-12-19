import { createHash } from 'node:crypto';
import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { JobWithMetadata } from 'pg-boss';
import {
  CaseTransitionsService,
  type Roi,
} from '../cases/case-transitions.service.js';
import {
  CaseFileKind,
  CaseStatus,
  IntakeKind,
} from '../generated/prisma/enums.js';
import { BossService } from '../jobs/boss.service.js';
import { errorCode, storageStatus } from '../jobs/error-text.js';
import { QUEUES, type IntakeJobData } from '../jobs/queues.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QcQueue } from '../qc/qc.queue.js';
import { StorageService } from '../storage/storage.service.js';
import type { StructuredRx } from './scenarios.js';

export type IntakeHandleResult = 'skipped' | 'processed';

/** The parts of a pg-boss job (fetched with includeMetadata) the worker reads. */
export type IntakeJob = Pick<
  JobWithMetadata<IntakeJobData>,
  'data' | 'retryCount' | 'retryLimit'
>;

/** What the portal recorded for a submission (IntakeSubmission.rawPayload). */
interface Payload {
  meshPrefix: string;
  doctorId?: string;
  rxStructured?: StructuredRx;
  rxNotes?: string;
}

/**
 * What the lab is shown for a failed intake once the case exists: a fixed
 * text per known cause, never the error's message. The lab UI shows it after
 * "QC failed: ", and its Retry QC re-sends the intake job (QcQueue.resendIntake).
 */
function intakeErrorText(err: unknown): string {
  const status = storageStatus(err);
  if (status === 404) {
    return 'scan intake could not find the scan files; check them and retry';
  }
  if (status !== undefined) {
    return 'scan intake could not copy the scan files; retry';
  }
  return 'scan intake failed; retry';
}

/** Turns an intake submission into a case (or a rescan of one) and starts QC. */
@Injectable()
export class IntakeWorker implements OnApplicationBootstrap {
  private readonly logger = new Logger(IntakeWorker.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transitions: CaseTransitionsService,
    private readonly queue: QcQueue,
    private readonly storage: StorageService,
    private readonly boss: BossService,
  ) {}

  // After every onModuleInit, so BossService has started pg-boss and created the queues.
  async onApplicationBootstrap(): Promise<void> {
    await this.boss.boss.work(
      QUEUES.intake,
      { includeMetadata: true },
      async ([job]: JobWithMetadata<IntakeJobData>[]) => this.processJob(job),
    );
  }

  /**
   * pg-boss handler body. A thrown attempt is retried up to retryLimit times;
   * on the last one the error is recorded before rethrowing, so the job still
   * ends `failed` in pg-boss and the failure is visible.
   */
  async processJob(job: IntakeJob): Promise<IntakeHandleResult> {
    try {
      return await this.handle(job.data.submissionId);
    } catch (err) {
      if (job.retryCount >= job.retryLimit) {
        await this.onFinalFailure(job.data.submissionId, err);
      }
      throw err;
    }
  }

  /**
   * Logs the failure by class and code and, when the submission already has
   * its case and that case is still waiting for these files (RECEIVED, or
   * ON_HOLD for a rescan), shows a fixed description on the case. A
   * submission that failed before its case was created has only the log.
   */
  async onFinalFailure(submissionId: string, err: unknown): Promise<void> {
    this.logger.error(
      `intake of submission ${submissionId} failed: ${errorCode(err)}`,
    );
    const sub = await this.prisma.intakeSubmission.findUnique({
      where: { id: submissionId },
      select: { caseId: true },
    });
    if (!sub?.caseId) return;
    const { count } = await this.prisma.case.updateMany({
      where: {
        id: sub.caseId,
        status: { in: [CaseStatus.RECEIVED, CaseStatus.ON_HOLD] },
      },
      data: { qcError: intakeErrorText(err) },
    });
    if (count > 0) await this.transitions.publishCurrentStatus(sub.caseId);
  }

  /**
   * Safe to run again after a failure at any point: the case is created in the
   * same transaction that links it to the submission, the copies land on the
   * same keys, file rows are inserted once, and QC is started only when a
   * previous attempt has not already done it.
   */
  async handle(submissionId: string): Promise<IntakeHandleResult> {
    const sub = await this.prisma.intakeSubmission.findUniqueOrThrow({
      where: { id: submissionId },
    });
    if (sub.processedAt) return 'skipped';
    const payload = sub.rawPayload as unknown as Payload;

    let caseId = sub.caseId;
    if (sub.kind === IntakeKind.NEW) {
      caseId ??= await this.createCase(
        submissionId,
        sub.scanSubmittedAt,
        payload,
      );
    }
    if (!caseId) throw new Error(`Submission ${submissionId} has no case`);

    const prepKey = await this.copyMesh(
      payload.meshPrefix,
      'prep.stl',
      caseId,
      submissionId,
      CaseFileKind.PREP_ARCH,
    );
    await this.copyMesh(
      payload.meshPrefix,
      'opposing.stl',
      caseId,
      submissionId,
      CaseFileKind.OPPOSING_ARCH,
    );

    if (await this.needsStart(sub.kind, caseId, prepKey)) {
      // Every scan, first or rescan, arrives through the portal.
      await this.queue.start(caseId, 'portal');
    }
    await this.prisma.intakeSubmission.update({
      where: { id: submissionId },
      data: { processedAt: new Date() },
    });
    return 'processed';
  }

  private async createCase(
    submissionId: string,
    scanSubmittedAt: Date,
    payload: Payload,
  ): Promise<string> {
    const doctor = await this.prisma.doctor.findUniqueOrThrow({
      where: { id: payload.doctorId },
      select: { id: true, labId: true },
    });
    const meta = JSON.parse(
      Buffer.from(
        await this.storage.getObject(`${payload.meshPrefix}case.json`),
      ).toString('utf8'),
    ) as { roi: Roi; toothFdi: number };
    const created = await this.transitions.createCase(
      {
        labId: doctor.labId,
        doctorId: doctor.id,
        toothFdi: meta.toothFdi,
        roi: meta.roi,
        rxStructured: { ...payload.rxStructured },
        rxNotes: payload.rxNotes ?? '',
        scanSubmittedAt,
        actor: 'portal',
      },
      async (tx, c) => {
        await tx.intakeSubmission.update({
          where: { id: submissionId },
          data: { caseId: c.id },
        });
      },
    );
    return created.id;
  }

  /** Copies one mesh to this submission's own key and records it once. */
  private async copyMesh(
    prefix: string,
    name: string,
    caseId: string,
    submissionId: string,
    kind: CaseFileKind,
  ): Promise<string> {
    const from = `${prefix}${name}`;
    const to = `cases/${caseId}/${submissionId}/${name}`;
    const sha256 = createHash('sha256')
      .update(await this.storage.getObject(from))
      .digest('hex');
    await this.storage.copyObject(from, to);
    await this.prisma.caseFile.createMany({
      data: [{ caseId, kind, storageKey: to, sha256 }],
      skipDuplicates: true,
    });
    return to;
  }

  private async needsStart(
    kind: IntakeKind,
    caseId: string,
    prepKey: string,
  ): Promise<boolean> {
    const c = await this.prisma.case.findUniqueOrThrow({
      where: { id: caseId },
      select: { status: true },
    });
    if (kind === IntakeKind.NEW) return c.status === CaseStatus.RECEIVED;
    const [run, file] = await Promise.all([
      this.prisma.qcRun.findFirst({
        where: { caseId },
        orderBy: { attempt: 'desc' },
        select: { prepFileId: true },
      }),
      this.prisma.caseFile.findUnique({
        where: { caseId_storageKey: { caseId, storageKey: prepKey } },
        select: { id: true },
      }),
    ]);
    // An earlier attempt already started the run on these files.
    if (run && run.prepFileId === file?.id) return false;
    if (c.status === CaseStatus.ON_HOLD) return true;
    // The case moved on through another submission: record this one only.
    this.logger.warn(
      `Rescan for case ${caseId} arrived while it is ${c.status}; QC not started`,
    );
    return false;
  }
}
