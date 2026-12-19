import { describe, expect, it } from 'vitest'
import type { SuggestionBasis } from '../api'
import { OUTCOME_LABEL, SUGGESTION_LABEL, suggestionReason } from './labels'

/** 17:04 local time on 18 Dec 2026, whatever the test machine's zone. */
const AT = new Date(2026, 11, 18, 17, 4).toISOString()

const clearance: SuggestionBasis = {
  reasonGroup: 'clearance',
  shippedGuaranteeStatus: 'EXCLUDED',
  hasQcRecord: true,
  dentistChoice: 'PROCEED',
  decidedBy: 'DENTIST',
  decidedAt: AT,
  minClearanceMm: 0.6,
  followUp: null,
  logBrokenAtSeq: null,
}

describe('suggestionReason', () => {
  it('names the dentist who chose Proceed as is, when and at what finding', () => {
    expect(suggestionReason(clearance, 'Too thin or perforated after adjustment')).toBe(
      'Clearance-related remake; the dentist chose Proceed as is on 18 Dec 2026, 17:04, after a 0.60 mm finding',
    )
  })

  it('names the assistant when the assistant chose', () => {
    expect(suggestionReason({ ...clearance, decidedBy: 'ASSISTANT' }, 'x')).toBe(
      'Clearance-related remake; the assistant chose Proceed as is on 18 Dec 2026, 17:04, after a 0.60 mm finding',
    )
  })

  it('says a Proceed recorded by the lab after a call was not the dentist’s', () => {
    const basis = {
      ...clearance,
      dentistChoice: 'CALL_ME' as const,
      followUp: { recordedBy: 'M. Ortiz', recordedAt: AT, note: 'Agreed.' },
    }
    expect(suggestionReason(basis, 'x')).toBe(
      'Clearance-related remake; Proceed as is was recorded by M. Ortiz after a call on 18 Dec 2026, 17:04, not by the dentist',
    )
  })

  it('a passed case shipped with the guarantee', () => {
    const basis = {
      ...clearance,
      shippedGuaranteeStatus: 'ELIGIBLE' as const,
      dentistChoice: null,
      decidedBy: null,
      decidedAt: null,
      minClearanceMm: 1.2,
    }
    expect(suggestionReason(basis, 'x')).toBe(
      'Clearance-related remake; the case passed QC at 1.20 mm and shipped with the guarantee',
    )
  })

  it('a case with no QC record', () => {
    expect(
      suggestionReason({ ...clearance, hasQcRecord: false, minClearanceMm: null }, 'x'),
    ).toBe('Clearance-related remake; there is no QC record for this case')
  })

  it('a guarantee that was not settled at shipping', () => {
    for (const status of ['PENDING_RX', 'NOT_APPLICABLE', null] as const) {
      expect(suggestionReason({ ...clearance, shippedGuaranteeStatus: status }, 'x')).toBe(
        'Clearance-related remake; the guarantee was not settled when the case shipped',
      )
    }
  })

  it('a record that fails verification comes before every other clearance line', () => {
    for (const status of ['ELIGIBLE', 'EXCLUDED'] as const) {
      expect(
        suggestionReason({ ...clearance, shippedGuaranteeStatus: status, logBrokenAtSeq: 7 }, 'x'),
      ).toBe(
        "Clearance-related remake; the case's record fails verification at event #7, so the stored guarantee status is not relied on",
      )
    }
  })

  it('a fracture', () => {
    expect(suggestionReason({ ...clearance, reasonGroup: 'fracture' }, 'Fracture')).toBe(
      "Fracture; the cause can't be read from the record",
    )
  })

  it('any other reason', () => {
    expect(suggestionReason({ ...clearance, reasonGroup: 'other' }, 'Shade')).toBe(
      'Shade is outside the clearance guarantee',
    )
  })
})

describe('labels', () => {
  it('charge suggestion shows the rate', () => {
    expect(SUGGESTION_LABEL('CHARGE_PER_POLICY', 50)).toBe('Charge per policy (50%)')
    expect(SUGGESTION_LABEL('COVERED', null)).toBe('Covered by the guarantee')
    expect(SUGGESTION_LABEL('TECHNICIAN_JUDGES', null)).toBe('Technician judges')
    expect(SUGGESTION_LABEL('OUTSIDE_GUARANTEE', null)).toBe(
      'Outside the clearance guarantee; normal remake policy',
    )
    expect(OUTCOME_LABEL).toEqual({
      COVERED_BY_GUARANTEE: 'Covered by guarantee',
      CHARGED_PER_POLICY: 'Charged per policy',
      WAIVED_GOODWILL: 'Waived as goodwill',
      NORMAL_REMAKE: 'Normal remake (outside the guarantee)',
    })
  })
})
