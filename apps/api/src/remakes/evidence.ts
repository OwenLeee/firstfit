import type { LogCheck } from '../cases/case-log.js';
import { toQcFindingDto } from '../cases/finding-dto.js';
import { storedDate } from '../dates.js';
import type {
  Decision,
  QcFinding,
  QcRun,
  Remake,
} from '../generated/prisma/client.js';
import { QcFindingType } from '../generated/prisma/enums.js';
import type { RemakeViewDto, SuggestionBasisDto } from './dto.js';
import { REASON_GROUP, REASON_LABELS } from './remake-rules.js';

const iso = (d: Date | null) => d?.toISOString() ?? null;

/** The message as sent, read from the stored JSON. */
function sentMessage(d: Decision): {
  subject: string | null;
  body: string | null;
} {
  const m = (d.finalMessage ?? null) as {
    subject?: unknown;
    body?: unknown;
  } | null;
  return {
    subject: typeof m?.subject === 'string' ? m.subject : null,
    body: typeof m?.body === 'string' ? m.body : null,
  };
}

/**
 * The remake as the case page shows it, from rows already loaded: the remake,
 * the QC run it recorded (with its findings), the dentist's decision on that
 * run, and the log check the case detail computed. Nothing here reads the
 * database or checks the log a second time.
 */
export function buildRemakeView(i: {
  remake: Remake;
  run: (QcRun & { findings: QcFinding[] }) | null;
  /** The case's threshold (mm), used when the run has no clearance finding. */
  thresholdMm: number | null;
  dentistDecision: Decision | null;
  chain: LogCheck;
  policyChargeRatePct: number;
}): RemakeViewDto {
  const { remake: r, run, dentistDecision: d } = i;
  const stored = r.suggestionBasis as unknown as Omit<
    SuggestionBasisDto,
    'logBrokenAtSeq'
  > & { logBrokenAtSeq?: number | null };
  // A basis stored before the log check was kept reads as a verified log.
  const basis: SuggestionBasisDto = {
    ...stored,
    logBrokenAtSeq: stored.logBrokenAtSeq ?? null,
  };
  const clearance = run?.findings.find(
    (f) => f.type === QcFindingType.CLEARANCE,
  );
  const decision =
    r.outcome !== null && r.decidedBy !== null && r.decidedAt !== null
      ? {
          outcome: r.outcome,
          chargeRatePct: r.chargeRatePct,
          override: r.override ?? false,
          note: r.decisionNote,
          decidedBy: r.decidedBy,
          decidedAt: r.decidedAt.toISOString(),
        }
      : null;
  return {
    id: r.id,
    reason: r.reason,
    reasonLabel: REASON_LABELS[r.reason],
    reasonGroup: REASON_GROUP[r.reason],
    requestedOn: storedDate(r.requestedOn),
    note: r.note,
    loggedBy: r.loggedBy,
    loggedAt: r.loggedAt.toISOString(),
    suggestion: {
      kind: r.suggestion,
      chargeRatePct: r.suggestedChargeRatePct,
      basis,
    },
    policyChargeRatePct: i.policyChargeRatePct,
    decision,
    evidence: {
      qcRun: run
        ? {
            id: run.id,
            attempt: run.attempt,
            minClearanceMm: run.minClearanceMm,
            thresholdMm: clearance?.thresholdMm ?? i.thresholdMm,
          }
        : null,
      findings: (run?.findings ?? []).map(toQcFindingDto),
      dentistDecision:
        d?.choice != null
          ? {
              choice: d.choice,
              decidedBy: d.decidedBy,
              decidedAt: iso(d.decidedAt),
              sentAt: iso(d.sentAt),
              ...sentMessage(d),
              hash: d.hash,
            }
          : null,
      followUp: basis?.followUp ?? null,
      shippedGuaranteeStatus: r.shippedGuaranteeStatus,
      chain: { valid: i.chain.valid, brokenAtSeq: i.chain.brokenAtSeq },
    },
  };
}
