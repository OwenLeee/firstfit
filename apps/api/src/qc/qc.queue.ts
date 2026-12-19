import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { CaseTransitionsService } from '../cases/case-transitions.service.js';
import {
  CaseFileKind,
  CaseStatus,
  FieldSource,
} from '../generated/prisma/enums.js';
import { BossService } from '../jobs/boss.service.js';
import { errorCode } from '../jobs/error-text.js';
import {
  QUEUES,
  type QcJobData,
  type QueueName,
  type RxJobData,
} from '../jobs/queues.js';
import { PrismaService, type TxClient } from '../prisma/prisma.service.js';
import { isReplaceableStandIn } from '../rx/stand-in.js';

/**
 * Whether this QC run needs an Rx extraction job, called under the case lock.
 * Not when a technician set the material. A stored extraction is reused, except
 * the stand-in left when the engine could not be reached: that one is deleted,
 * so the run waits for the new extraction instead of deciding on it. If the
 * engine fails again, the Rx job stores the stand-in again. A stand-in a
 * technician confirmed is kept (see isReplaceableStandIn).
 */
async function prepareRx(tx: TxClient, caseId: string): Promise<boolean> {
  const c = await tx.case.findUniqueOrThrow({
    where: { id: caseId },
    select: {
      materialSource: true,
      rxExtraction: {
        select: { id: true, status: true, response: true, confirmedBy: true },
      },
    },
  });
  if (c.materialSource === FieldSource.TECHNICIAN) return false;
  if (c.rxExtraction === null) return true;
  if (!isReplaceableStandIn(c.rxExtraction)) return false;
  await tx.rxExtraction.delete({ where: { id: c.rxExtraction.id } });
  return true;
}

/** Starts QC runs and enqueues their clearance and Rx extraction jobs. */
@Injectable()
export class QcQueue {
  private readonly logger = new Logger(QcQueue.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transitions: CaseTransitionsService,
    private readonly boss: BossService,
  ) {}

  /**
   * RECEIVED | ON_HOLD -> QC_RUNNING with a new QC run on the newest prep and
   * opposing arches, then enqueues its clearance job (and the Rx extraction
   * job, when one is needed; see prepareRx) once the transition has committed.
   * `actor` is who the event is logged under.
   */
  async start(caseId: string, actor = 'system'): Promise<{ qcRunId: string }> {
    let qcRunId = '';
    let rx = false;
    await this.transitions.transition(
      caseId,
      CaseStatus.QC_RUNNING,
      actor,
      {},
      async (tx) => {
        const newest = async (kind: CaseFileKind) => {
          const file = await tx.caseFile.findFirst({
            where: { caseId, kind },
            orderBy: { createdAt: 'desc' },
            select: { id: true },
          });
          if (!file) {
            throw new ConflictException(`Case ${caseId} has no ${kind} file`);
          }
          return file.id;
        };
        const last = await tx.qcRun.findFirst({
          where: { caseId },
          orderBy: { attempt: 'desc' },
          select: { attempt: true },
        });
        const run = await tx.qcRun.create({
          data: {
            caseId,
            attempt: (last?.attempt ?? 0) + 1,
            prepFileId: await newest(CaseFileKind.PREP_ARCH),
            opposingFileId: await newest(CaseFileKind.OPPOSING_ARCH),
          },
        });
        qcRunId = run.id;
        rx = await prepareRx(tx, caseId);
        await tx.case.update({
          where: { id: caseId },
          data: { qcError: null },
        });
      },
    );
    await this.send(QUEUES.qcClearance, { caseId, qcRunId });
    if (rx) await this.send(QUEUES.rxExtract, { caseId });
    return { qcRunId };
  }

  /**
   * Re-sends the latest run's job for a QC_RUNNING case whose job failed for
   * good or was swept as stuck (qcError set), and the Rx extraction job when
   * the case has none (that job may be the one lost) or only the stand-in (see
   * prepareRx). The run's startedAt is reset to now, since the sweep's stuck
   * check reads it. No transition; the case lock keeps a decision that is
   * finishing from reading an extraction this deletes.
   */
  async resend(caseId: string): Promise<void> {
    const { run, rx } = await this.prisma.$transaction(async (tx) => {
      await this.transitions.lockCase(tx, caseId);
      const run = await tx.qcRun.findFirst({
        where: { caseId },
        orderBy: { attempt: 'desc' },
        select: { id: true },
      });
      const count = run
        ? (
            await tx.case.updateMany({
              where: {
                id: caseId,
                status: CaseStatus.QC_RUNNING,
                qcError: { not: null },
              },
              data: { qcError: null },
            })
          ).count
        : 0;
      if (!run || count === 0) {
        throw new ConflictException(
          `Case ${caseId} is not QC_RUNNING with a recorded QC error`,
        );
      }
      // The run starts again now, so the sweep gives the re-sent job its full
      // time before treating it as stuck.
      await tx.qcRun.update({
        where: { id: run.id },
        data: { startedAt: new Date() },
      });
      return { run, rx: await prepareRx(tx, caseId) };
    });
    await this.transitions.publishCurrentStatus(caseId);
    await this.send(QUEUES.qcClearance, { caseId, qcRunId: run.id });
    if (rx) await this.send(QUEUES.rxExtract, { caseId });
  }

  /**
   * Re-sends the intake job of a RECEIVED or ON_HOLD case whose scan intake
   * failed for good (qcError set). Every submission of the case not yet
   * processed is re-sent: the failed one is among them, and the intake job is
   * safe to run again, so one still on its way is processed only once.
   */
  async resendIntake(caseId: string): Promise<void> {
    const submissions = await this.prisma.$transaction(async (tx) => {
      await this.transitions.lockCase(tx, caseId);
      const subs = await tx.intakeSubmission.findMany({
        where: { caseId, processedAt: null },
        orderBy: { receivedAt: 'asc' },
        select: { id: true },
      });
      const count =
        subs.length > 0
          ? (
              await tx.case.updateMany({
                where: {
                  id: caseId,
                  status: { in: [CaseStatus.RECEIVED, CaseStatus.ON_HOLD] },
                  qcError: { not: null },
                },
                data: { qcError: null },
              })
            ).count
          : 0;
      if (count === 0) {
        throw new ConflictException(
          `Case ${caseId} has no failed scan intake to retry`,
        );
      }
      return subs;
    });
    await this.transitions.publishCurrentStatus(caseId);
    for (const { id } of submissions) {
      try {
        await this.boss.send(QUEUES.intake, { submissionId: id });
      } catch (err) {
        this.logger.error(
          `enqueueing intake of submission ${id} failed: ${errorCode(err)}`,
        );
        await this.prisma.case.update({
          where: { id: caseId },
          data: { qcError: `failed to enqueue ${QUEUES.intake} job; retry` },
        });
        await this.transitions.publishCurrentStatus(caseId);
        throw err;
      }
    }
  }

  private async send(
    queue: QueueName,
    data: QcJobData | RxJobData,
  ): Promise<void> {
    try {
      await this.boss.send(queue, data);
    } catch (err) {
      // Without a job the case would sit in QC_RUNNING; record the error so it
      // surfaces with a retry (resend) instead. The message is not kept.
      this.logger.error(
        `enqueueing ${queue} for case ${data.caseId} failed: ${errorCode(err)}`,
      );
      await this.prisma.case.update({
        where: { id: data.caseId },
        data: { qcError: `failed to enqueue ${queue} job; retry` },
      });
      await this.transitions.publishCurrentStatus(data.caseId);
      throw err;
    }
  }
}
