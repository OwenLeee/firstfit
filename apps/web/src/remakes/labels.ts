import type {
  DentistChoice,
  DentistDecidedBy,
  GuaranteeSuggestion,
  RemakeOutcome,
  RemakeReason,
  SuggestionBasis,
} from '../api'
import { formatDayTime, formatMm } from '../format'

/** Each remake reason in plain words, as the API names them. */
export const REASON_LABEL: Record<RemakeReason, string> = {
  TOO_THIN_OR_PERFORATED: 'Too thin or perforated after adjustment',
  HIGH_OCCLUSION: 'High occlusion, needed heavy adjustment',
  MARGIN_OR_SEATING: 'Margin or seating',
  CONTACTS: 'Contacts',
  SHADE: 'Shade',
  FRACTURE: 'Fracture',
  OTHER: 'Other',
}

/** The reasons as the log form groups them. */
export const REASON_GROUPS: { label: string; reasons: RemakeReason[] }[] = [
  {
    label: 'Clearance-related',
    reasons: ['TOO_THIN_OR_PERFORATED', 'HIGH_OCCLUSION'],
  },
  { label: 'Other', reasons: ['MARGIN_OR_SEATING', 'CONTACTS', 'SHADE', 'OTHER'] },
  { label: 'Cause not determinable from the record', reasons: ['FRACTURE'] },
]

/** A suggestion in plain words, with the rate when it charges. */
export function SUGGESTION_LABEL(
  kind: GuaranteeSuggestion,
  ratePct: number | null,
): string {
  switch (kind) {
    case 'COVERED':
      return 'Covered by the guarantee'
    case 'CHARGE_PER_POLICY':
      return ratePct === null ? 'Charge per policy' : `Charge per policy (${ratePct}%)`
    case 'TECHNICIAN_JUDGES':
      return 'Technician judges'
    case 'OUTSIDE_GUARANTEE':
      return 'Outside the clearance guarantee; normal remake policy'
  }
}

export const OUTCOME_LABEL: Record<RemakeOutcome, string> = {
  COVERED_BY_GUARANTEE: 'Covered by guarantee',
  CHARGED_PER_POLICY: 'Charged per policy',
  WAIVED_GOODWILL: 'Waived as goodwill',
  NORMAL_REMAKE: 'Normal remake (outside the guarantee)',
}

/** The outcomes in the order the decision form lists them. */
export const OUTCOMES: RemakeOutcome[] = [
  'COVERED_BY_GUARANTEE',
  'CHARGED_PER_POLICY',
  'WAIVED_GOODWILL',
  'NORMAL_REMAKE',
]

/** Why the suggestion is what it is, from what it was computed from. */
export function suggestionReason(basis: SuggestionBasis, reasonLabel: string): string {
  if (basis.reasonGroup === 'fracture') {
    return "Fracture; the cause can't be read from the record"
  }
  if (basis.reasonGroup === 'other') {
    return `${reasonLabel} is outside the clearance guarantee`
  }
  const lead = 'Clearance-related remake; '
  if (basis.logBrokenAtSeq !== null) {
    return `${lead}the case's record fails verification at event #${basis.logBrokenAtSeq}, so the stored guarantee status is not relied on`
  }
  if (!basis.hasQcRecord) return `${lead}there is no QC record for this case`
  if (basis.shippedGuaranteeStatus === 'ELIGIBLE') {
    const at =
      basis.minClearanceMm === null ? '' : ` at ${formatMm(basis.minClearanceMm)}`
    return `${lead}the case passed QC${at} and shipped with the guarantee`
  }
  if (basis.shippedGuaranteeStatus === 'EXCLUDED') {
    if (basis.followUp) {
      const f = basis.followUp
      return `${lead}Proceed as is was recorded by ${f.recordedBy} after a call on ${formatDayTime(f.recordedAt)}, not by the dentist`
    }
    const who = basis.decidedBy === 'ASSISTANT' ? 'the assistant' : 'the dentist'
    const when = basis.decidedAt ? ` on ${formatDayTime(basis.decidedAt)}` : ''
    const finding =
      basis.minClearanceMm === null
        ? ''
        : `, after a ${formatMm(basis.minClearanceMm)} finding`
    return `${lead}${who} chose Proceed as is${when}${finding}`
  }
  return `${lead}the guarantee was not settled when the case shipped`
}

/** The outcome that agrees with a suggestion; none when the technician judges. */
export function suggestedOutcome(kind: GuaranteeSuggestion): RemakeOutcome | null {
  switch (kind) {
    case 'COVERED':
      return 'COVERED_BY_GUARANTEE'
    case 'CHARGE_PER_POLICY':
      return 'CHARGED_PER_POLICY'
    case 'OUTSIDE_GUARANTEE':
      return 'NORMAL_REMAKE'
    case 'TECHNICIAN_JUDGES':
      return null
  }
}

/**
 * Whether a decision needs a note: it differs from the suggestion (another
 * outcome, or a charge at another rate), or the technician judges. The API
 * applies the same rule and is the authority.
 */
export function noteRequired(
  suggestion: { kind: GuaranteeSuggestion; chargeRatePct: number | null },
  outcome: RemakeOutcome,
  chargeRatePct: number | null,
): boolean {
  const expected = suggestedOutcome(suggestion.kind)
  if (expected === null) return true
  if (outcome !== expected) return true
  return outcome === 'CHARGED_PER_POLICY' && chargeRatePct !== suggestion.chargeRatePct
}

/** The dentist's choice as the message offered it. */
export const CHOICE_LABEL: Record<DentistChoice, string> = {
  RESCAN: 'Rescan now',
  PROCEED: 'Proceed as is',
  CALL_ME: 'Call me',
}

export const DECIDED_BY_LABEL: Record<DentistDecidedBy, string> = {
  DENTIST: 'The dentist',
  ASSISTANT: 'The assistant',
}
