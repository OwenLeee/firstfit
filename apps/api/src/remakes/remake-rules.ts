import {
  type DecidedBy,
  type DecisionChoice,
  GuaranteeStatus,
  GuaranteeSuggestion,
  RemakeOutcome,
  RemakeReason,
} from '../generated/prisma/enums.js';

/**
 * What a remake reason is about: the clearance the guarantee covers, a
 * fracture (which may or may not come from thin material), or anything else.
 */
export type ReasonGroup = 'clearance' | 'fracture' | 'other';

export const REASON_GROUP: Record<RemakeReason, ReasonGroup> = {
  [RemakeReason.TOO_THIN_OR_PERFORATED]: 'clearance',
  [RemakeReason.HIGH_OCCLUSION]: 'clearance',
  [RemakeReason.FRACTURE]: 'fracture',
  [RemakeReason.MARGIN_OR_SEATING]: 'other',
  [RemakeReason.CONTACTS]: 'other',
  [RemakeReason.SHADE]: 'other',
  [RemakeReason.OTHER]: 'other',
};

export const REASON_LABELS: Record<RemakeReason, string> = {
  [RemakeReason.TOO_THIN_OR_PERFORATED]:
    'Too thin or perforated after adjustment',
  [RemakeReason.HIGH_OCCLUSION]: 'High occlusion, needed heavy adjustment',
  [RemakeReason.MARGIN_OR_SEATING]: 'Margin or seating',
  [RemakeReason.CONTACTS]: 'Contacts',
  [RemakeReason.SHADE]: 'Shade',
  [RemakeReason.FRACTURE]: 'Fracture',
  [RemakeReason.OTHER]: 'Other',
};

/**
 * What a suggestion was computed from, stored with the remake
 * (`Remake.suggestionBasis`) so the page can say why it was made.
 */
export type SuggestionBasis = {
  reasonGroup: ReasonGroup;
  shippedGuaranteeStatus: GuaranteeStatus | null;
  hasQcRecord: boolean;
  dentistChoice: DecisionChoice | null;
  decidedBy: DecidedBy | null;
  decidedAt: string | null;
  minClearanceMm: number | null;
  /** Set when the lab recorded Proceed as is after a follow-up call. */
  followUp: { recordedBy: string; recordedAt: string; note: string } | null;
  /** Where the case log failed verification when the remake was logged; null when it verified. */
  logBrokenAtSeq: number | null;
};

/** A guarantee suggestion: what the lab's policy points to, and at what rate. */
export type Suggestion = {
  kind: GuaranteeSuggestion;
  chargeRatePct: number | null;
};

/**
 * The lab's guarantee policy applied to a remake. Only a clearance reason
 * with a QC record can be decided from the record: covered when the case
 * shipped ELIGIBLE, charged at the policy rate when the dentist's own
 * Proceed excluded it. A Proceed the lab recorded after a call rests on the
 * lab's own note, and a case with an incomplete record (no QC run, the
 * guarantee pending or never applicable) has nothing to go on: the
 * technician judges. So does a case whose log fails verification: its stored
 * guarantee status is not relied on. So does a fracture. Every other reason
 * is outside the clearance guarantee.
 */
export function suggestGuarantee(i: {
  reason: RemakeReason;
  shippedGuaranteeStatus: GuaranteeStatus | null;
  hasQcRecord: boolean;
  proceedRecordedByLab: boolean;
  /** Whether the case log verified when the remake was logged. */
  logVerified: boolean;
  policyChargeRatePct: number;
}): Suggestion {
  const judges = {
    kind: GuaranteeSuggestion.TECHNICIAN_JUDGES,
    chargeRatePct: null,
  };
  switch (REASON_GROUP[i.reason]) {
    case 'other':
      return {
        kind: GuaranteeSuggestion.OUTSIDE_GUARANTEE,
        chargeRatePct: null,
      };
    case 'fracture':
      return judges;
    case 'clearance':
      if (!i.logVerified || !i.hasQcRecord) return judges;
      if (i.shippedGuaranteeStatus === GuaranteeStatus.ELIGIBLE) {
        return { kind: GuaranteeSuggestion.COVERED, chargeRatePct: null };
      }
      if (
        i.shippedGuaranteeStatus === GuaranteeStatus.EXCLUDED &&
        !i.proceedRecordedByLab
      ) {
        return {
          kind: GuaranteeSuggestion.CHARGE_PER_POLICY,
          chargeRatePct: i.policyChargeRatePct,
        };
      }
      return judges;
  }
}

/** The outcome that agrees with a suggestion; none when the technician judges. */
export function suggestedOutcome(
  kind: GuaranteeSuggestion,
): RemakeOutcome | null {
  switch (kind) {
    case GuaranteeSuggestion.COVERED:
      return RemakeOutcome.COVERED_BY_GUARANTEE;
    case GuaranteeSuggestion.CHARGE_PER_POLICY:
      return RemakeOutcome.CHARGED_PER_POLICY;
    case GuaranteeSuggestion.OUTSIDE_GUARANTEE:
      return RemakeOutcome.NORMAL_REMAKE;
    case GuaranteeSuggestion.TECHNICIAN_JUDGES:
      return null;
  }
}

/** A decision measured against its suggestion. */
export type DecisionAgainstSuggestion = {
  suggestion: Suggestion;
  outcome: RemakeOutcome;
  chargeRatePct: number | null;
};

/**
 * Whether the decision differs from the suggestion: another outcome, or a
 * charge at another rate. A technician's judgement has nothing to differ
 * from, so it is never an override.
 */
export function isOverride(i: DecisionAgainstSuggestion): boolean {
  const expected = suggestedOutcome(i.suggestion.kind);
  if (expected === null) return false;
  if (i.outcome !== expected) return true;
  return (
    i.outcome === RemakeOutcome.CHARGED_PER_POLICY &&
    i.chargeRatePct !== i.suggestion.chargeRatePct
  );
}

/** A decision that differs from the suggestion, or a technician's judgement, is written down. */
export function noteRequired(i: DecisionAgainstSuggestion): boolean {
  return (
    isOverride(i) || i.suggestion.kind === GuaranteeSuggestion.TECHNICIAN_JUDGES
  );
}
