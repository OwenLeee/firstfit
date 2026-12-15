import {
  ConflictException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PgBoss } from 'pg-boss';
import { CaseTransitionsService } from '../cases/case-transitions.service.js';
import { config } from '../config.js';
import { CaseStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const QC_QUEUE = 'qc.clearance';
export const QC_RETRY_LIMIT = 2;
export const QC_RETRY_DELAY_SEC = 5;

export interface QcJobData {
  caseId: string;
}

/** Owns the pg-boss instance and enqueues clearance jobs. */
@Injectable()
export class QcQueue implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QcQueue.name);
  readonly boss: PgBoss;

  constructor(
    private readonly prisma: PrismaService,
    private readonly transitions: CaseTransitionsService,
  ) {
    this.boss = new PgBoss(config.databaseUrl);
    this.boss.on('error', (err) => this.logger.error(err));
  }

  async onModuleInit(): Promise<void> {
    await this.boss.start();
    await this.boss.createQueue(QC_QUEUE, {
      retryLimit: QC_RETRY_LIMIT,
      retryDelay: QC_RETRY_DELAY_SEC,
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.boss.stop();
  }

  /** RECEIVED | ON_HOLD -> QC_RUNNING, then enqueue once the transition has committed. */
  async start(caseId: string): Promise<void> {
    await this.transitions.transition(
      caseId,
      CaseStatus.QC_RUNNING,
      'system',
      {},
      async (tx) => {
        await tx.case.update({
          where: { id: caseId },
          data: { qcError: null },
        });
      },
    );
    await this.send(caseId);
  }

  /** Re-enqueues a QC_RUNNING case whose job failed for good (qcError set). No transition. */
  async resend(caseId: string): Promise<void> {
    const { count } = await this.prisma.case.updateMany({
      where: {
        id: caseId,
        status: CaseStatus.QC_RUNNING,
        qcError: { not: null },
      },
      data: { qcError: null },
    });
    if (count === 0) {
      throw new ConflictException(
        `Case ${caseId} is not QC_RUNNING with a recorded QC error`,
      );
    }
    await this.send(caseId);
  }

  private async send(caseId: string): Promise<void> {
    const data: QcJobData = { caseId };
    try {
      await this.boss.send(QC_QUEUE, data);
    } catch (err) {
      // Without a job the case would sit in QC_RUNNING forever; record the
      // error so it surfaces with a retry (resend) instead.
      await this.prisma.case.update({
        where: { id: caseId },
        data: { qcError: `failed to enqueue QC job: ${String(err)}` },
      });
      throw err;
    }
  }
}
