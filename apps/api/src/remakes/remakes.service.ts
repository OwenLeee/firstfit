import { randomUUID } from 'node:crypto';
import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import {
  CaseTransitionsService,
  IllegalTransitionError,
} from '../cases/case-transitions.service.js';
import { checkRequestedOn, toStoredDate } from '../dates.js';
import type { CaseEvent, Prisma } from '../generated/prisma/client.js';
import {
  CaseStatus,
  DecisionStatus,
  GuaranteeStatus,
  QcFindingType,
} from '../generated/prisma/enums.js';
import { PrismaService, type TxClient } from '../prisma/prisma.service.js';
import type {
  LogRemakeRequestDto,
  LogRemakeResultDto,
  ShipRequestDto,
  ShipResultDto,
} from './dto.js';
import {
  REASON_GROUP,
  type SuggestionBasis,
  suggestGuarantee,
} from './remake-rules.js';

/** The policy rate when a lab has no guarantee policy row: the schema's default. */
export const DEFAULT_EXCLUDED_CHARGE_RATE_PCT = 50;

/** 409 whose body names the status the case has now. */
export class WrongStatus extends HttpException {
  constructor(message: string, status: CaseStatus) {
    super({ message, status }, HttpStatus.CONFLICT);
  }
}

const SHIPPABLE = new Set<CaseStatus>([
  CaseStatus.QC_PASSED,
  CaseStatus.READY_FOR_DESIGN,
]);

const GUARANTEE_STATUSES = new Set<unknown>(Object.values(GuaranteeStatus));

const payloadOf = (e: Pick<CaseEvent, 'payload'>) =>
  (e.payload ?? {}) as Record<string, unknown>;

/** The lab policy rate (percent) for a remake the guarantee excludes. */
export async function policyChargeRatePct(
  db: Pick<TxClient, 'guaranteePolicy'>,
  labId: string,
): Promise<number> {
  const policy = await db.guaranteePolicy.findUnique({ where: { labId } });
  return policy?.excludedChargeRatePct ?? DEFAULT_EXCLUDED_CHARGE_RATE_PCT;
}

/**
 * Shipping a case and logging a remake on it. Each step is one transitionWith
 * under the case lock, so two people recording the same step at once record
 * it once; the other gets 409 with the status the case has now.
 */
@Injectable()
export class RemakesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CaseTransitionsService)
    private readonly transitions: CaseTransitionsService,
  ) {}

  /**
   * Ships a case from READY_FOR_DESIGN, or from QC_PASSED through
   * READY_FOR_DESIGN in one step with two chained events. The shipped event
   * records the guarantee status at that moment.
   */
  async ship(caseId: string, req: ShipRequestDto): Promise<ShipResultDto> {
    const now = new Date();
    await this.conflictsAsStatus(caseId, () =>
      this.transitions.transitionWith(caseId, req.shippedBy, async (_tx, c) => {
        if (!SHIPPABLE.has(c.status)) {
          throw new WrongStatus(
            'Only a case that passed QC or is ready for design can be shipped.',
            c.status,
          );
        }
        const shipped = {
          kind: 'shipped',
          shipped_by: req.shippedBy,
          guarantee_status: c.guaranteeStatus,
        };
        const apply = async (t: TxClient) => {
          await t.case.update({
            where: { id: caseId },
            data: { shippedAt: now },
          });
        };
        if (c.status === CaseStatus.READY_FOR_DESIGN) {
          return { to: CaseStatus.SHIPPED, payload: shipped, apply };
        }
        return {
          to: CaseStatus.READY_FOR_DESIGN,
          payload: { kind: 'released_to_design', released_by: req.shippedBy },
          // oxlint-disable-next-line unicorn/no-thenable -- the chained step, not a promise; its value is never callable
          then: { to: CaseStatus.SHIPPED, payload: shipped },
          apply,
        };
      }),
    );
    return { shippedAt: now.toISOString() };
  }

  /**
   * Logs a remake on a shipped case: SHIPPED -> REMAKE_REVIEW. Everything the
   * suggestion rests on is read under the lock: the lab's policy rate, the
   * guarantee status recorded at shipping, the measured QC run, the
   * dentist's decision on it and any Proceed the lab recorded after a call.
   */
  async logRemake(
    caseId: string,
    req: LogRemakeRequestDto & { note: string },
    now: Date,
  ): Promise<LogRemakeResultDto> {
    const remakeId = randomUUID();
    await this.conflictsAsStatus(caseId, () =>
      this.transitions.transitionWith(caseId, req.loggedBy, async (tx, c) => {
        if (c.status !== CaseStatus.SHIPPED) {
          throw new WrongStatus(
            'A remake can be logged only on a shipped case.',
            c.status,
          );
        }
        const requestedOn = checkRequestedOn(req.requestedOn, c.shippedAt, now);
        const rate = await policyChargeRatePct(tx, c.labId);
        const events = await tx.caseEvent.findMany({
          where: { caseId },
          orderBy: { seq: 'asc' },
        });
        const shippedEvent = events.findLast(
          (e) => e.toStatus === CaseStatus.SHIPPED,
        );
        const recorded = shippedEvent
          ? payloadOf(shippedEvent).guarantee_status
          : undefined;
        const shippedGuaranteeStatus = GUARANTEE_STATUSES.has(recorded)
          ? (recorded as GuaranteeStatus)
          : c.guaranteeStatus;
        const run = await tx.qcRun.findFirst({
          where: { caseId, clearanceDoneAt: { not: null } },
          orderBy: { attempt: 'desc' },
          include: {
            findings: { where: { type: QcFindingType.CLEARANCE }, take: 1 },
          },
        });
        const decision = run
          ? await tx.decision.findFirst({
              where: { qcRunId: run.id, status: DecisionStatus.DECIDED },
              orderBy: { decidedAt: 'desc' },
            })
          : null;
        // The latest follow-up record counts only when it was Proceed as is.
        const followUpEvent = events.findLast(
          (e) => payloadOf(e).kind === 'follow_up_resolved',
        );
        const followUpPayload = followUpEvent ? payloadOf(followUpEvent) : null;
        const followUp =
          followUpEvent && followUpPayload?.outcome === 'PROCEED'
            ? {
                recordedBy: followUpEvent.actor,
                recordedAt: followUpEvent.createdAt.toISOString(),
                note:
                  typeof followUpPayload.note === 'string'
                    ? followUpPayload.note
                    : '',
              }
            : null;
        const suggestion = suggestGuarantee({
          reason: req.reason,
          shippedGuaranteeStatus,
          hasQcRecord: run !== null,
          proceedRecordedByLab: followUp !== null,
          policyChargeRatePct: rate,
        });
        const basis: SuggestionBasis = {
          reasonGroup: REASON_GROUP[req.reason],
          shippedGuaranteeStatus,
          hasQcRecord: run !== null,
          dentistChoice: decision?.choice ?? null,
          decidedBy: decision?.decidedBy ?? null,
          decidedAt: decision?.decidedAt?.toISOString() ?? null,
          minClearanceMm:
            run?.findings[0]?.measuredMm ?? run?.minClearanceMm ?? null,
          followUp,
        };
        return {
          to: CaseStatus.REMAKE_REVIEW,
          payload: {
            kind: 'remake_logged',
            remake_id: remakeId,
            reason: req.reason,
            reason_group: basis.reasonGroup,
            requested_on: requestedOn,
            note: req.note,
            logged_by: req.loggedBy,
            suggestion: suggestion.kind,
            suggested_charge_rate_pct: suggestion.chargeRatePct,
          },
          apply: async (t) => {
            await t.remake.create({
              data: {
                id: remakeId,
                caseId,
                reason: req.reason,
                requestedOn: toStoredDate(requestedOn),
                note: req.note,
                loggedBy: req.loggedBy,
                loggedAt: now,
                suggestion: suggestion.kind,
                suggestedChargeRatePct: suggestion.chargeRatePct,
                suggestionBasis: basis as unknown as Prisma.InputJsonObject,
                shippedGuaranteeStatus,
                qcRunId: run?.id ?? null,
                dentistDecisionId: decision?.id ?? null,
              },
            });
          },
        };
      }),
    );
    return { remakeId };
  }

  /**
   * Runs a transition; an illegal transition (the case moved between the
   * plan's check and the table's) is answered like a wrong status.
   */
  private async conflictsAsStatus(
    caseId: string,
    run: () => Promise<unknown>,
  ): Promise<void> {
    try {
      await run();
    } catch (err) {
      if (!(err instanceof IllegalTransitionError)) throw err;
      const c = await this.prisma.case.findUniqueOrThrow({
        where: { id: caseId },
        select: { status: true },
      });
      throw new WrongStatus('The case has moved on.', c.status);
    }
  }
}
