import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import {
  CaseTransitionsService,
  IllegalTransitionError,
} from '../cases/case-transitions.service.js';
import { checkRequestedOn, toStoredDate } from '../dates.js';
import { verifyCaseLog } from '../cases/case-log.js';
import {
  type Case,
  type CaseEvent,
  Prisma,
} from '../generated/prisma/client.js';
import {
  CaseStatus,
  DecisionStatus,
  GuaranteeStatus,
  QcFindingType,
} from '../generated/prisma/enums.js';
import { WrongStatus } from '../case-steps.js';
import { PrismaService, type TxClient } from '../prisma/prisma.service.js';
import type {
  LogRemakeRequestDto,
  LogRemakeResultDto,
  RemakeDecisionRequestDto,
  RemakeViewDto,
  ShipRequestDto,
  ShipResultDto,
} from './dto.js';
import { buildRemakeView } from './evidence.js';
import {
  isOverride,
  noteRequired,
  REASON_GROUP,
  type SuggestionBasis,
  suggestGuarantee,
} from './remake-rules.js';

export const NOTE_REQUIRED =
  'A note is required when the decision differs from the suggestion';

/** The policy rate when a lab has no guarantee policy row: the schema's default. */
export const DEFAULT_EXCLUDED_CHARGE_RATE_PCT = 50;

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
 * What the remake section reads, inside the caller's snapshot: the remake,
 * the QC run and dentist decision it recorded, and the lab's policy rate.
 * Null when the case has no remake. No QC run follows shipping, so the
 * recorded run is also the case's latest.
 */
export async function loadRemakeRows(
  tx: TxClient,
  c: Pick<Case, 'id' | 'labId'>,
) {
  const remake = await tx.remake.findUnique({ where: { caseId: c.id } });
  if (!remake) return null;
  const run = remake.qcRunId
    ? await tx.qcRun.findUnique({
        where: { id: remake.qcRunId },
        include: { findings: { orderBy: { createdAt: 'asc' } } },
      })
    : null;
  const dentistDecision = remake.dentistDecisionId
    ? await tx.decision.findUnique({ where: { id: remake.dentistDecisionId } })
    : null;
  return {
    remake,
    run,
    dentistDecision,
    policyChargeRatePct: await policyChargeRatePct(tx, c.labId),
  };
}

/** 409 whose body is the remake as recorded now. */
class AlreadyDecided extends HttpException {
  constructor(view: RemakeViewDto) {
    super(view, HttpStatus.CONFLICT);
  }
}

/** A plan's refusal for a case not waiting for a remake decision. */
class NotDecidable extends Error {}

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
          next: { to: CaseStatus.SHIPPED, payload: shipped },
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
        // The same check the case page shows: a log that fails it does not
        // vouch for the guarantee status stored in it.
        const sent = await tx.decision.findMany({
          where: { caseId, sentAt: { not: null } },
        });
        const log = verifyCaseLog(
          events,
          c.status,
          sent.map((d) => ({ ...d, sentAt: d.sentAt! })),
        );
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
          logVerified: log.valid,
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
          logBrokenAtSeq: log.valid ? null : log.brokenAtSeq,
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
   * Records the lab's decision on a logged remake: REMAKE_REVIEW ->
   * REMAKE_IN_PROGRESS. A decision that differs from the suggestion, or any
   * decision where the technician judges, needs a note (400 without one). A
   * case not waiting for a decision is 409 with the remake as recorded, or
   * with the case's status when it has no remake.
   */
  async decide(
    caseId: string,
    req: RemakeDecisionRequestDto & { note: string },
  ): Promise<RemakeViewDto> {
    const now = new Date();
    try {
      await this.transitions.transitionWith(
        caseId,
        req.decidedBy,
        async (tx, c) => {
          const remake = await tx.remake.findUnique({ where: { caseId } });
          if (
            c.status !== CaseStatus.REMAKE_REVIEW ||
            !remake ||
            remake.outcome !== null
          ) {
            throw new NotDecidable();
          }
          const chargeRatePct = req.chargeRatePct ?? null;
          const decision = {
            suggestion: {
              kind: remake.suggestion,
              chargeRatePct: remake.suggestedChargeRatePct,
            },
            outcome: req.outcome,
            chargeRatePct,
          };
          if (noteRequired(decision) && req.note === '') {
            throw new BadRequestException(NOTE_REQUIRED);
          }
          const override = isOverride(decision);
          const note = req.note === '' ? null : req.note;
          return {
            to: CaseStatus.REMAKE_IN_PROGRESS,
            payload: {
              kind: 'remake_decided',
              remake_id: remake.id,
              outcome: req.outcome,
              charge_rate_pct: chargeRatePct,
              suggestion: remake.suggestion,
              suggested_charge_rate_pct: remake.suggestedChargeRatePct,
              override,
              note,
              decided_by: req.decidedBy,
            },
            apply: async (t) => {
              const { count } = await t.remake.updateMany({
                where: { id: remake.id, outcome: null },
                data: {
                  outcome: req.outcome,
                  chargeRatePct,
                  override,
                  decisionNote: note,
                  decidedBy: req.decidedBy,
                  decidedAt: now,
                },
              });
              if (count === 0) throw new NotDecidable();
            },
          };
        },
      );
    } catch (err) {
      if (
        err instanceof NotDecidable ||
        err instanceof IllegalTransitionError
      ) {
        const view = await this.view(caseId);
        if (view) throw new AlreadyDecided(view);
        const c = await this.prisma.case.findUniqueOrThrow({
          where: { id: caseId },
          select: { status: true },
        });
        throw new WrongStatus(
          'There is no logged remake waiting for a decision.',
          c.status,
        );
      }
      throw err;
    }
    const view = await this.view(caseId);
    if (!view) throw new Error(`remake on case ${caseId} disappeared`);
    return view;
  }

  /**
   * The remake as the case page shows it, read in one repeatable-read
   * snapshot with the log it is checked against; null when none is logged.
   */
  async view(caseId: string): Promise<RemakeViewDto | null> {
    const read = await this.prisma.$transaction(
      async (tx) => {
        const c = await tx.case.findUnique({
          where: { id: caseId },
          include: { events: { orderBy: { seq: 'asc' } } },
        });
        if (!c) return null;
        const rows = await loadRemakeRows(tx, c);
        if (!rows) return null;
        const sent = await tx.decision.findMany({
          where: { caseId, sentAt: { not: null } },
        });
        return { c, rows, sent };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    if (!read) return null;
    const { c, rows, sent } = read;
    return buildRemakeView({
      ...rows,
      thresholdMm: c.thresholdMm,
      chain: verifyCaseLog(
        c.events,
        c.status,
        sent.map((d) => ({ ...d, sentAt: d.sentAt! })),
      ),
    });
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
