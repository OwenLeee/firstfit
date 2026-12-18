import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Case, CaseEvent, Prisma } from '../generated/prisma/client.js';
import { CaseStatus } from '../generated/prisma/enums.js';
import { PrismaService, type TxClient } from '../prisma/prisma.service.js';
import { computeEventHash, GENESIS_HASH } from './case-hash.js';
import { canTransition } from './case-state.js';

/** Region of interest around the prep tooth, in millimetres (mirrors the engine's Roi). */
export interface Roi {
  center: [number, number, number];
  radius_mm: number;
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
  constructor(private readonly prisma: PrismaService) {}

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
    return this.prisma.$transaction(async (tx) => {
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
  }

  async transition(
    caseId: string,
    to: CaseStatus,
    actor: string,
    payload: Record<string, unknown>,
    apply?: (tx: TxClient) => Promise<void>,
  ): Promise<CaseEvent> {
    return this.prisma.$transaction(async (tx) => {
      await this.lockCase(tx, caseId);
      const { status: from } = await tx.case.findUniqueOrThrow({
        where: { id: caseId },
        select: { status: true },
      });
      if (!canTransition(from, to)) throw new IllegalTransitionError(from, to);
      const event = await this.appendEvent(
        tx,
        caseId,
        from,
        to,
        actor,
        payload,
      );
      await tx.case.update({ where: { id: caseId }, data: { status: to } });
      await apply?.(tx);
      return event;
    });
  }

  /**
   * Row-locks the case until the surrounding transaction ends, serialising all
   * appends to its event log. Public for the concurrency test.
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
