import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { Case, CaseEvent, Prisma } from '../generated/prisma/client.js';
import { CaseStatus, GuaranteeStatus } from '../generated/prisma/enums.js';
import { LiveEvents } from '../events/live-events.service.js';
import { PrismaService, type TxClient } from '../prisma/prisma.service.js';
import { computeEventHash, GENESIS_HASH } from './case-hash.js';
import { canTransition } from './case-state.js';

/** Region of interest around the prep tooth, in millimetres (mirrors the engine's Roi). */
export interface Roi {
  center: [number, number, number];
  radius_mm: number;
}

/** A status change decided by a transitionWith plan. */
export type PlannedTransition = {
  to: CaseStatus;
  payload: Record<string, unknown>;
  /**
   * A second step from `to`, recorded in the same transaction as its own
   * event chained to the first. Either both events commit or neither does.
   */
  next?: { to: CaseStatus; payload: Record<string, unknown> };
  apply?: (tx: TxClient) => Promise<void>;
};

/** Options for transitionWith. */
export type TransitionOptions = {
  /**
   * Lets the plan record a same-status event for a technician's Rx confirm
   * (payload `kind: "rx_confirmed"`) while the case waits or once the
   * dentist has answered: PENDING_REVIEW, AWAITING_DECISION, ON_HOLD,
   * READY_FOR_DESIGN, FOLLOW_UP, or QC_PASSED with the guarantee PENDING_RX.
   * The status is left as it is. Every other same-status move is still
   * rejected.
   */
  allowRxConfirm?: boolean;
};

/** Statuses an Rx confirm is recorded in without a status change. */
const RX_CONFIRM_IN_PLACE = new Set<CaseStatus>([
  CaseStatus.QC_PASSED,
  CaseStatus.PENDING_REVIEW,
  CaseStatus.AWAITING_DECISION,
  CaseStatus.ON_HOLD,
  CaseStatus.READY_FOR_DESIGN,
  CaseStatus.FOLLOW_UP,
]);

/** Whether `planned` is an Rx confirm the case records in place. */
function isRxConfirmInPlace(
  current: Case,
  planned: PlannedTransition,
  options: TransitionOptions,
): boolean {
  return (
    options.allowRxConfirm === true &&
    planned.payload.kind === 'rx_confirmed' &&
    planned.to === current.status &&
    RX_CONFIRM_IN_PLACE.has(current.status) &&
    (current.status !== CaseStatus.QC_PASSED ||
      current.guaranteeStatus === GuaranteeStatus.PENDING_RX)
  );
}

/** Thrown when a transition is not allowed from the case's current status (HTTP 409). */
export class IllegalTransitionError extends ConflictException {
  constructor(
    readonly from: CaseStatus,
    readonly to: CaseStatus,
  ) {
    super(`Illegal case transition ${from} -> ${to}`);
    this.name = 'IllegalTransitionError';
  }
}

/** The only writer of Case.status; every change is recorded in the hash-chained CaseEvent log. */
@Injectable()
export class CaseTransitionsService {
  private readonly logger = new Logger(CaseTransitionsService.name);

  // Injected explicitly: scripts run under tsx, without decorator metadata.
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Optional() @Inject(LiveEvents) private readonly live?: LiveEvents,
  ) {}

  async createCase(
    input: {
      labId: string;
      doctorId: string;
      toothFdi: number;
      roi: Roi;
      rxStructured: Record<string, unknown>;
      rxNotes: string;
      scanSubmittedAt: Date;
      actor: string;
    },
    apply?: (tx: TxClient, created: Case) => Promise<void>,
  ): Promise<Case> {
    const created = await this.prisma.$transaction(async (tx) => {
      const created = await tx.case.create({
        data: {
          status: CaseStatus.RECEIVED,
          labId: input.labId,
          doctorId: input.doctorId,
          toothFdi: input.toothFdi,
          roi: input.roi as unknown as Prisma.InputJsonObject,
          rxStructured: input.rxStructured as Prisma.InputJsonObject,
          rxNotes: input.rxNotes,
          scanSubmittedAt: input.scanSubmittedAt,
          ingestedAt: new Date(),
        },
      });
      await this.appendEvent(
        tx,
        created.id,
        null,
        CaseStatus.RECEIVED,
        input.actor,
        {},
      );
      await apply?.(tx, created);
      return created;
    });
    this.live?.publish({
      type: 'case.updated',
      caseId: created.id,
      status: created.status,
    });
    return created;
  }

  /**
   * Tells open lab pages the case changed without a status change (a QC
   * error, a draft, a new link), with the status it has now. Call it after the
   * write has committed. A failed read is logged, never thrown: the write it
   * announces has already happened.
   */
  async publishCurrentStatus(caseId: string): Promise<void> {
    if (!this.live) return;
    try {
      const c = await this.prisma.case.findUnique({
        where: { id: caseId },
        select: { status: true },
      });
      if (c)
        this.live.publish({ type: 'case.updated', caseId, status: c.status });
    } catch (err) {
      this.logger.warn(`live update for case ${caseId} failed: ${String(err)}`);
    }
  }

  /** Moves the case to a fixed target status. See transitionWith. */
  async transition(
    caseId: string,
    to: CaseStatus,
    actor: string,
    payload: Record<string, unknown>,
    apply?: (tx: TxClient) => Promise<void>,
  ): Promise<CaseEvent> {
    const event = await this.transitionWith(caseId, actor, async () => ({
      to,
      payload,
      apply,
    }));
    if (!event) throw new Error('unreachable: a fixed plan always transitions');
    return event;
  }

  /**
   * Runs `plan` under the case's row lock and records the transition it
   * returns, all in one transaction: lock, read the case, plan, check the
   * transition table, append the event, update the status, apply. A plan
   * with `next` records two steps: both are checked before anything is
   * written, both events are appended in order, the status becomes
   * `next.to`, and only that final status is published. A `null`
   * plan records nothing and returns null; anything the plan throws (an
   * HttpException included) reaches the caller unchanged and rolls back.
   *
   * Use this for every status change that depends on what is read under the
   * lock. Never call transition() from inside `plan` or `apply`: it opens a
   * second transaction that waits on the lock this one holds.
   */
  async transitionWith(
    caseId: string,
    actor: string,
    plan: (tx: TxClient, current: Case) => Promise<PlannedTransition | null>,
    options: TransitionOptions = {},
  ): Promise<CaseEvent | null> {
    const done = await this.prisma.$transaction(async (tx) => {
      await this.lockCase(tx, caseId);
      const current = await tx.case.findUniqueOrThrow({
        where: { id: caseId },
      });
      const planned = await plan(tx, current);
      if (!planned) return null;
      const from = current.status;
      const inPlace = isRxConfirmInPlace(current, planned, options);
      if (!inPlace && !canTransition(from, planned.to)) {
        throw new IllegalTransitionError(from, planned.to);
      }
      const next = planned.next;
      // An in-place confirm leaves the status as it is; a chained step after
      // it would leave the status behind the last event.
      if (next && inPlace) {
        throw new Error('An in-place Rx confirm has no chained step');
      }
      if (next && !canTransition(planned.to, next.to)) {
        throw new IllegalTransitionError(planned.to, next.to);
      }
      let event = await this.appendEvent(
        tx,
        caseId,
        from,
        planned.to,
        actor,
        planned.payload,
      );
      if (next) {
        event = await this.appendEvent(
          tx,
          caseId,
          planned.to,
          next.to,
          actor,
          next.payload,
        );
      }
      const to = next?.to ?? planned.to;
      if (!inPlace) {
        await tx.case.update({ where: { id: caseId }, data: { status: to } });
      }
      await planned.apply?.(tx);
      return { event, to };
    });
    if (!done) return null;
    // After commit, so a listener that refetches sees the new status.
    this.live?.publish({
      type: 'case.updated',
      caseId,
      status: done.to,
    });
    return done.event;
  }

  /**
   * Row-locks the case until the surrounding transaction ends, serialising all
   * appends to its event log. Public for the concurrency test and for writes
   * that change no status but must not interleave with a transition (a new
   * dentist link against the sweep's expiry).
   */
  async lockCase(tx: TxClient, caseId: string): Promise<void> {
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM "Case" WHERE id = ${caseId}::uuid FOR UPDATE`;
    if (rows.length === 0)
      throw new NotFoundException(`Case ${caseId} not found`);
  }

  /**
   * Appends the next hash-chained event. Does no transition-table check and
   * assumes the caller holds the case lock. Public for the concurrency test.
   */
  async appendEvent(
    tx: TxClient,
    caseId: string,
    from: CaseStatus | null,
    to: CaseStatus,
    actor: string,
    payload: Record<string, unknown>,
  ): Promise<CaseEvent> {
    const last = await tx.caseEvent.findFirst({
      where: { caseId },
      orderBy: { seq: 'desc' },
      select: { seq: true, hash: true },
    });
    const seq = (last?.seq ?? 0) + 1;
    const prevHash = last?.hash ?? GENESIS_HASH;
    const createdAt = new Date();
    const hash = computeEventHash({
      caseId,
      seq,
      fromStatus: from,
      toStatus: to,
      actor,
      payload,
      createdAt: createdAt.toISOString(),
      prevHash,
    });
    return tx.caseEvent.create({
      data: {
        caseId,
        seq,
        fromStatus: from,
        toStatus: to,
        actor,
        payload: payload as Prisma.InputJsonObject,
        prevHash,
        hash,
        createdAt,
      },
    });
  }
}
