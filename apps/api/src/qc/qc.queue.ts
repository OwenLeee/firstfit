import { ConflictException, Injectable } from '@nestjs/common';
import { CaseTransitionsService } from '../cases/case-transitions.service.js';
import { CaseFileKind, CaseStatus } from '../generated/prisma/enums.js';
import { BossService } from '../jobs/boss.service.js';
import { QUEUES, type QcJobData } from '../jobs/queues.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Starts QC runs and enqueues their clearance jobs. */
@Injectable()
export class QcQueue {
  constructor(
    private readonly prisma: PrismaService,
    private readonly transitions: CaseTransitionsService,
    private readonly boss: BossService,
  ) {}

  /**
   * RECEIVED | ON_HOLD -> QC_RUNNING with a new QC run on the newest prep and
   * opposing arches, then enqueues its job once the transition has committed.
   */
  async start(caseId: string): Promise<{ qcRunId: string }> {
    let qcRunId = '';
    await this.transitions.transition(
      caseId,
      CaseStatus.QC_RUNNING,
      'system',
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
        await tx.case.update({
          where: { id: caseId },
          data: { qcError: null },
        });
      },
    );
    await this.send({ caseId, qcRunId });
    return { qcRunId };
  }

  /**
   * Re-sends the latest run's job for a QC_RUNNING case whose job failed for
   * good or was swept as stuck (qcError set). No transition.
   */
  async resend(caseId: string): Promise<void> {
    const run = await this.prisma.qcRun.findFirst({
      where: { caseId },
      orderBy: { attempt: 'desc' },
      select: { id: true },
    });
    const count = run
      ? (
          await this.prisma.case.updateMany({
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
    await this.send({ caseId, qcRunId: run.id });
  }

  private async send(data: QcJobData): Promise<void> {
    try {
      await this.boss.send(QUEUES.qcClearance, data);
    } catch (err) {
      // Without a job the case would sit in QC_RUNNING; record the error so it
      // surfaces with a retry (resend) instead.
      await this.prisma.case.update({
        where: { id: data.caseId },
        data: { qcError: `failed to enqueue QC job: ${String(err)}` },
      });
      throw err;
    }
  }
}
