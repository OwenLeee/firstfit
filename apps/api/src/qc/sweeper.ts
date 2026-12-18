import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { CaseStatus } from '../generated/prisma/enums.js';
import { BossService } from '../jobs/boss.service.js';
import { QUEUES } from '../jobs/queues.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** A QC run still unfinished this long after it started is treated as stuck. */
export const QC_STUCK_AFTER_MS = 5 * 60_000;
export const QC_STUCK_ERROR = 'QC did not finish; retry';

export type SweepResult = { stuckQc: number };

/**
 * Periodic safety net (the `ops.sweep` job, every minute) for work a crashed
 * process left behind.
 */
@Injectable()
export class Sweeper implements OnApplicationBootstrap {
  constructor(
    private readonly prisma: PrismaService,
    private readonly boss: BossService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.boss.boss.work(QUEUES.sweep, async () => {
      await this.sweep();
    });
  }

  async sweep(now = new Date()): Promise<SweepResult> {
    return { stuckQc: await this.markStuckQc(now) };
  }

  /**
   * Gives a QC_RUNNING case whose latest run started too long ago a qcError,
   * so it shows a retry (QcQueue.resend) instead of spinning forever.
   */
  private async markStuckQc(now: Date): Promise<number> {
    const cutoff = new Date(now.getTime() - QC_STUCK_AFTER_MS);
    const running = await this.prisma.case.findMany({
      where: { status: CaseStatus.QC_RUNNING, qcError: null },
      select: {
        id: true,
        qcRuns: {
          orderBy: { attempt: 'desc' },
          take: 1,
          select: { startedAt: true },
        },
      },
    });
    let marked = 0;
    for (const c of running) {
      const latest = c.qcRuns[0];
      if (!latest || latest.startedAt >= cutoff) continue;
      // Guarded: the case may have finished or been marked since the read.
      const { count } = await this.prisma.case.updateMany({
        where: {
          id: c.id,
          status: CaseStatus.QC_RUNNING,
          qcError: null,
          // A rescan may have started a fresh run since the read.
          qcRuns: { none: { startedAt: { gte: cutoff } } },
        },
        data: { qcError: QC_STUCK_ERROR },
      });
      marked += count;
    }
    return marked;
  }
}
