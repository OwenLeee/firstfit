import {
  GuaranteeStatus,
  GuaranteeSuggestion,
  RemakeOutcome,
  RemakeReason,
} from '../generated/prisma/enums.js';
import {
  isOverride,
  noteRequired,
  REASON_GROUP,
  REASON_LABELS,
  suggestGuarantee,
  suggestedOutcome,
} from './remake-rules.js';

const POLICY = 50;

const suggest = (
  reason: RemakeReason,
  shippedGuaranteeStatus: GuaranteeStatus | null,
  over: {
    hasQcRecord?: boolean;
    proceedRecordedByLab?: boolean;
    logVerified?: boolean;
  } = {},
) =>
  suggestGuarantee({
    reason,
    shippedGuaranteeStatus,
    hasQcRecord: over.hasQcRecord ?? true,
    proceedRecordedByLab: over.proceedRecordedByLab ?? false,
    logVerified: over.logVerified ?? true,
    policyChargeRatePct: POLICY,
  });

const judges = {
  kind: GuaranteeSuggestion.TECHNICIAN_JUDGES,
  chargeRatePct: null,
};

describe('suggestGuarantee', () => {
  it('clearance ELIGIBLE with a QC record is covered', () => {
    expect(
      suggest(RemakeReason.HIGH_OCCLUSION, GuaranteeStatus.ELIGIBLE),
    ).toEqual({
      kind: GuaranteeSuggestion.COVERED,
      chargeRatePct: null,
    });
  });

  it('clearance EXCLUDED suggests charge at the policy rate', () => {
    expect(
      suggest(RemakeReason.TOO_THIN_OR_PERFORATED, GuaranteeStatus.EXCLUDED),
    ).toEqual({
      kind: GuaranteeSuggestion.CHARGE_PER_POLICY,
      chargeRatePct: 50,
    });
  });

  it('clearance EXCLUDED by a lab-recorded proceed suggests technician judges and needs a note', () => {
    const s = suggest(
      RemakeReason.TOO_THIN_OR_PERFORATED,
      GuaranteeStatus.EXCLUDED,
      {
        proceedRecordedByLab: true,
      },
    );
    expect(s).toEqual(judges);
    for (const outcome of Object.values(RemakeOutcome)) {
      expect(
        noteRequired({
          suggestion: s,
          outcome,
          chargeRatePct:
            outcome === RemakeOutcome.CHARGED_PER_POLICY ? 50 : null,
        }),
      ).toBe(true);
    }
  });

  it('clearance on a log that fails verification suggests technician judges and needs a note', () => {
    for (const status of [GuaranteeStatus.ELIGIBLE, GuaranteeStatus.EXCLUDED]) {
      const s = suggest(RemakeReason.TOO_THIN_OR_PERFORATED, status, {
        logVerified: false,
      });
      expect(s).toEqual(judges);
      for (const outcome of Object.values(RemakeOutcome)) {
        expect(
          noteRequired({
            suggestion: s,
            outcome,
            chargeRatePct:
              outcome === RemakeOutcome.CHARGED_PER_POLICY ? 50 : null,
          }),
        ).toBe(true);
      }
    }
  });

  it('a failed log check leaves fracture and other reasons as they are', () => {
    expect(
      suggest(RemakeReason.FRACTURE, GuaranteeStatus.ELIGIBLE, {
        logVerified: false,
      }),
    ).toEqual(judges);
    expect(
      suggest(RemakeReason.SHADE, GuaranteeStatus.ELIGIBLE, {
        logVerified: false,
      }),
    ).toEqual({
      kind: GuaranteeSuggestion.OUTSIDE_GUARANTEE,
      chargeRatePct: null,
    });
  });

  it('clearance PENDING_RX suggests technician judges', () => {
    expect(
      suggest(RemakeReason.HIGH_OCCLUSION, GuaranteeStatus.PENDING_RX),
    ).toEqual(judges);
  });

  it('clearance NOT_APPLICABLE suggests technician judges', () => {
    expect(
      suggest(
        RemakeReason.TOO_THIN_OR_PERFORATED,
        GuaranteeStatus.NOT_APPLICABLE,
      ),
    ).toEqual(judges);
  });

  it('clearance with no shipped guarantee status suggests technician judges', () => {
    expect(suggest(RemakeReason.TOO_THIN_OR_PERFORATED, null)).toEqual(judges);
  });

  it('clearance EXCLUDED with no QC record suggests technician judges', () => {
    expect(
      suggest(RemakeReason.TOO_THIN_OR_PERFORATED, GuaranteeStatus.EXCLUDED, {
        hasQcRecord: false,
      }),
    ).toEqual(judges);
  });

  it('clearance ELIGIBLE with no QC record suggests technician judges', () => {
    expect(
      suggest(RemakeReason.HIGH_OCCLUSION, GuaranteeStatus.ELIGIBLE, {
        hasQcRecord: false,
      }),
    ).toEqual(judges);
  });

  it('fracture suggests technician judges whatever the guarantee', () => {
    for (const status of [...Object.values(GuaranteeStatus), null]) {
      expect(suggest(RemakeReason.FRACTURE, status)).toEqual(judges);
    }
  });

  it('other reasons are outside the guarantee whatever the guarantee', () => {
    for (const reason of [
      RemakeReason.MARGIN_OR_SEATING,
      RemakeReason.CONTACTS,
      RemakeReason.SHADE,
      RemakeReason.OTHER,
    ]) {
      for (const status of [...Object.values(GuaranteeStatus), null]) {
        expect(suggest(reason, status)).toEqual({
          kind: GuaranteeSuggestion.OUTSIDE_GUARANTEE,
          chargeRatePct: null,
        });
      }
    }
  });
});

describe('reasons', () => {
  it('every reason has a group and a label', () => {
    for (const reason of Object.values(RemakeReason)) {
      expect(['clearance', 'fracture', 'other']).toContain(
        REASON_GROUP[reason],
      );
      expect(REASON_LABELS[reason]).toMatch(/\S/);
    }
    expect(REASON_LABELS).toEqual({
      TOO_THIN_OR_PERFORATED: 'Too thin or perforated after adjustment',
      HIGH_OCCLUSION: 'High occlusion, needed heavy adjustment',
      MARGIN_OR_SEATING: 'Margin or seating',
      CONTACTS: 'Contacts',
      SHADE: 'Shade',
      FRACTURE: 'Fracture',
      OTHER: 'Other',
    });
    expect(REASON_GROUP.TOO_THIN_OR_PERFORATED).toBe('clearance');
    expect(REASON_GROUP.HIGH_OCCLUSION).toBe('clearance');
    expect(REASON_GROUP.FRACTURE).toBe('fracture');
  });
});

describe('suggestedOutcome', () => {
  it('maps each suggestion to the outcome that agrees with it', () => {
    expect(suggestedOutcome(GuaranteeSuggestion.COVERED)).toBe(
      RemakeOutcome.COVERED_BY_GUARANTEE,
    );
    expect(suggestedOutcome(GuaranteeSuggestion.CHARGE_PER_POLICY)).toBe(
      RemakeOutcome.CHARGED_PER_POLICY,
    );
    expect(suggestedOutcome(GuaranteeSuggestion.OUTSIDE_GUARANTEE)).toBe(
      RemakeOutcome.NORMAL_REMAKE,
    );
    expect(suggestedOutcome(GuaranteeSuggestion.TECHNICIAN_JUDGES)).toBeNull();
  });
});

describe('isOverride and noteRequired', () => {
  const charge = {
    kind: GuaranteeSuggestion.CHARGE_PER_POLICY,
    chargeRatePct: 50,
  };

  it('waived as goodwill against a charge suggestion is an override needing a note', () => {
    const i = {
      suggestion: charge,
      outcome: RemakeOutcome.WAIVED_GOODWILL,
      chargeRatePct: null,
    };
    expect(isOverride(i)).toBe(true);
    expect(noteRequired(i)).toBe(true);
  });

  it('charged per policy at 40 against 50 is an override', () => {
    const i = {
      suggestion: charge,
      outcome: RemakeOutcome.CHARGED_PER_POLICY,
      chargeRatePct: 40,
    };
    expect(isOverride(i)).toBe(true);
    expect(noteRequired(i)).toBe(true);
  });

  it('charged per policy at 50 against 50 is not an override and needs no note', () => {
    const i = {
      suggestion: charge,
      outcome: RemakeOutcome.CHARGED_PER_POLICY,
      chargeRatePct: 50,
    };
    expect(isOverride(i)).toBe(false);
    expect(noteRequired(i)).toBe(false);
  });

  it('technician judges needs a note for every outcome and is never an override', () => {
    for (const outcome of Object.values(RemakeOutcome)) {
      const i = {
        suggestion: judges,
        outcome,
        chargeRatePct: outcome === RemakeOutcome.CHARGED_PER_POLICY ? 50 : null,
      };
      expect(isOverride(i)).toBe(false);
      expect(noteRequired(i)).toBe(true);
    }
  });
});
