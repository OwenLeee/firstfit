import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { CaseTransitionsService } from '../cases/case-transitions.service.js';
import { CaseStatus, DecisionStatus } from '../generated/prisma/enums.js';
import { BossService } from '../jobs/boss.service.js';
import { errorCode } from '../jobs/error-text.js';
import { QUEUES } from '../jobs/queues.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DECISION_ROUTER, type DecisionRouter } from './decision-router.js';

/** A QC run still unfinished this long after it started is treated as stuck. */
export const QC_STUCK_AFTER_MS = 5 * 60_000;
export const QC_STUCK_ERROR = 'QC did not finish; retry';

/**
 * A case still QC_FLAGGED this long after its last change was never routed
 * (the process died between the flag and the router).
 */
export const ROUTE_STALE_AFTER_MS = 30_000;
/**
 * A decision still DRAFTING this long after its draft job was asked for lost
 * that job (the process died before sending it). The job's own retries finish
 * well within this.
 */
export const DRAFT_STALE_AFTER_MS = 5 * 60_000;

export type SweepResult = {
  stuckQc: number;
  rerouted: number;
  redrafted: number;
  expiredDecisions: number;
};

/**
 * Periodic safety net (the `ops.sweep` job, every minute) for work a crashed
 * process left behind.
 */
@Injectable()
export class Sweeper implements OnApplicationBootstrap {
  private readonly logger = new Logger(Sweeper.name);

  // Injected explicitly: with a token on one parameter, a build without
  // decorator metadata (tsx) would leave the others undefined.
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BossService) private readonly boss: BossService,
    @Inject(DECISION_ROUTER) private readonly router: DecisionRouter,
    @Inject(CaseTransitionsService)
    private readonly transitions: CaseTransitionsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.boss.boss.work(QUEUES.sweep, async () => {
      await this.sweep();
    });
  }

  async sweep(now = new Date()): Promise<SweepResult> {
    const stuckQc = await this.pass('marking stuck QC', () =>
      this.markStuckQc(now),
    );
    // Before re-routing, so a decision the re-route creates is not re-sent.
    const redrafted = await this.pass('re-sending stale drafts', () =>
      this.resendStaleDrafts(now),
    );
    const rerouted = await this.pass('re-routing flagged cases', () =>
      this.rerouteFlagged(now),
    );
    const expiredDecisions = await this.pass('expiring decisions', () =>
      this.expireDecisions(now),
    );
    return { stuckQc, rerouted, redrafted, expiredDecisions };
  }

  /** Runs one pass; a pass that fails counts nothing and the sweep goes on. */
  private async pass(name: string, run: () => Promise<number>) {
    try {
      return await run();
    } catch (err) {
      this.logger.error(`${name} failed: ${errorCode(err)}`);
      return 0;
    }
  }

  /**
   * Moves a case whose dentist link ran out unanswered to FOLLOW_UP and marks
   * the request EXPIRED. The decision is re-checked under the case lock, so a
   * dentist tapping at the same moment and the sweep never both win.
   */
  async expireDecisions(now: Date): Promise<number> {
    const due = await this.prisma.decision.findMany({
      where: { status: DecisionStatus.SENT, tokenExpiresAt: { lt: now } },
      select: { id: true, caseId: true },
    });
    let expired = 0;
    for (const { id, caseId } of due) {
      try {
        const event = await this.transitions.transitionWith(
          caseId,
          'system',
          async (tx, c) => {
            const d = await tx.decision.findUnique({ where: { id } });
            if (
              c.status !== CaseStatus.AWAITING_DECISION ||
              d?.status !== DecisionStatus.SENT ||
              d.tokenExpiresAt === null ||
              d.tokenExpiresAt >= now
            ) {
              return null;
            }
            return {
              to: CaseStatus.FOLLOW_UP,
              payload: { decision_id: id, reason: 'expired' },
              apply: async (t) => {
                const { count } = await t.decision.updateMany({
                  where: { id, status: DecisionStatus.SENT },
                  data: { status: DecisionStatus.EXPIRED },
                });
                if (count === 0) throw new Error(`decision ${id} changed`);
              },
            };
          },
        );
        if (event) expired++;
      } catch (err) {
        this.logger.error(`expiring decision ${id} failed: ${errorCode(err)}`);
      }
    }
    return expired;
  }

  /**
   * Routes QC_FLAGGED cases left unrouted. The router re-checks the status
   * under the case lock, so a case routed meanwhile is skipped, not doubled.
   */
  private async rerouteFlagged(now: Date): Promise<number> {
    const cutoff = new Date(now.getTime() - ROUTE_STALE_AFTER_MS);
    const flagged = await this.prisma.case.findMany({
      where: { status: CaseStatus.QC_FLAGGED, updatedAt: { lt: cutoff } },
      select: { id: true },
    });
    let rerouted = 0;
    for (const { id } of flagged) {
      try {
        if ((await this.router.route(id)) !== 'skipped') rerouted++;
      } catch (err) {
        this.logger.error(`re-routing case ${id} failed: ${errorCode(err)}`);
      }
    }
    return rerouted;
  }

  /**
   * Re-sends the draft job of decisions still DRAFTING long after their job
   * was asked for (a redraft asks again, so it is not re-sent at once). The
   * queue holds one waiting or running job per decision, so a job still
   * queued is not doubled; the worker skips a decision no longer DRAFTING.
   */
  private async resendStaleDrafts(now: Date): Promise<number> {
    const cutoff = new Date(now.getTime() - DRAFT_STALE_AFTER_MS);
    const drafting = await this.prisma.decision.findMany({
      where: {
        status: DecisionStatus.DRAFTING,
        OR: [
          { draftRequestedAt: { lt: cutoff } },
          // Rows from before the request time was recorded.
          { draftRequestedAt: null, createdAt: { lt: cutoff } },
        ],
      },
      select: { id: true },
    });
    let resent = 0;
    for (const { id } of drafting) {
      try {
        const jobId = await this.boss.send(
          QUEUES.messageDraft,
          { decisionId: id },
          { singletonKey: id },
        );
        // Null: a job for the decision is still waiting or running.
        if (jobId === null) continue;
        await this.prisma.decision.updateMany({
          where: { id, status: DecisionStatus.DRAFTING },
          data: { draftRequestedAt: now },
        });
        resent++;
      } catch (err) {
        this.logger.error(
          `re-sending draft job for decision ${id} failed: ${errorCode(err)}`,
        );
      }
    }
    return resent;
  }

  /**
   * Gives a QC_RUNNING case whose latest run started too long ago a qcError,
   * so it shows a retry (QcQueue.resend) instead of spinning forever.
   */
  async markStuckQc(now: Date): Promise<number> {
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
      try {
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
        if (count > 0) await this.transitions.publishCurrentStatus(c.id);
        marked += count;
      } catch (err) {
        this.logger.error(
          `marking case ${c.id} stuck failed: ${errorCode(err)}`,
        );
      }
    }
    return marked;
  }
}
