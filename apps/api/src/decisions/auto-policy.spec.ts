import {
  FieldSource,
  Material,
  QcFindingType,
  Severity,
} from '../generated/prisma/enums.js';
import {
  type AutoPolicyInput,
  matchAutoPolicy,
  type PolicyLite,
  reviewReason,
} from './auto-policy.js';

const policy3: PolicyLite = {
  id: 'p3',
  number: 3,
  enabled: true,
  findingType: QcFindingType.CLEARANCE,
  material: Material.ZIRCONIA,
  maxSeverity: Severity.MEDIUM,
  templateId: 'clearance-below-threshold',
  templateVersion: 1,
  language: 'en',
};

const clearance = (severity: Severity = Severity.MEDIUM) => ({
  id: 'f1',
  type: QcFindingType.CLEARANCE,
  severity,
});

/** One MEDIUM clearance finding on a zirconia crown read from the notes. */
function storyline(over: Partial<AutoPolicyInput> = {}): AutoPolicyInput {
  return {
    findings: [clearance()],
    material: Material.ZIRCONIA,
    materialSource: FieldSource.LLM,
    doctor: { language: 'en', prefersCall: false },
    policies: [policy3],
    ...over,
  };
}

describe('matchAutoPolicy', () => {
  it('matches the storyline case to policy #3', () => {
    expect(matchAutoPolicy(storyline())?.number).toBe(3);
  });

  it('matches a structured material too', () => {
    expect(
      matchAutoPolicy(storyline({ materialSource: FieldSource.STRUCTURED }))
        ?.number,
    ).toBe(3);
  });

  it('matches a severity equal to the maximum', () => {
    expect(matchAutoPolicy(storyline())).not.toBeNull();
    expect(
      matchAutoPolicy(storyline({ findings: [clearance(Severity.LOW)] })),
    ).not.toBeNull();
  });

  it.each<[string, Partial<AutoPolicyInput>]>([
    [
      'an Rx finding is present',
      {
        findings: [
          {
            id: 'f2',
            type: QcFindingType.RX_CONFLICT,
            severity: Severity.LOW,
          },
        ],
      },
    ],
    [
      'an Rx finding comes with the clearance one',
      {
        findings: [
          clearance(),
          {
            id: 'f2',
            type: QcFindingType.RX_MISSING,
            severity: Severity.LOW,
          },
        ],
      },
    ],
    ['there are two findings', { findings: [clearance(), clearance()] }],
    ['there are no findings', { findings: [] }],
    [
      'a technician set the material',
      { materialSource: FieldSource.TECHNICIAN },
    ],
    ['the material source is unknown', { materialSource: null }],
    ['the material is unknown', { material: null }],
    ['the policy is disabled', { policies: [{ ...policy3, enabled: false }] }],
    [
      'the material is lithium disilicate',
      { material: Material.LITHIUM_DISILICATE },
    ],
    [
      'the language differs',
      { doctor: { language: 'de', prefersCall: false } },
    ],
    [
      'the doctor prefers a call',
      { doctor: { language: 'en', prefersCall: true } },
    ],
    [
      'the severity is above the maximum',
      { findings: [clearance(Severity.HIGH)] },
    ],
    ['there is no policy', { policies: [] }],
  ])('returns null when %s', (_, over) => {
    expect(matchAutoPolicy(storyline(over))).toBeNull();
  });

  it('skips a disabled policy for an enabled one that matches', () => {
    const disabled = { ...policy3, id: 'p1', number: 1, enabled: false };

    expect(
      matchAutoPolicy(storyline({ policies: [disabled, policy3] }))?.id,
    ).toBe('p3');
  });
});

describe('reviewReason', () => {
  const rx = {
    id: 'f2',
    type: QcFindingType.RX_CONFLICT,
    severity: Severity.LOW,
  };

  it('puts an Rx issue first', () => {
    expect(
      reviewReason(
        storyline({
          findings: [clearance(), rx],
          doctor: { language: 'en', prefersCall: true },
        }),
      ),
    ).toBe('rx_issue');
  });

  it('then several findings', () => {
    expect(
      reviewReason(
        storyline({
          findings: [clearance(), clearance()],
          doctor: { language: 'en', prefersCall: true },
        }),
      ),
    ).toBe('multiple_findings');
  });

  it('then a doctor who prefers a call', () => {
    expect(
      reviewReason(
        storyline({
          doctor: { language: 'en', prefersCall: true },
          policies: [{ ...policy3, enabled: false }],
        }),
      ),
    ).toBe('doctor_prefers_call');
  });

  it('then a disabled policy for the finding and material', () => {
    expect(
      reviewReason(storyline({ policies: [{ ...policy3, enabled: false }] })),
    ).toBe('policy_disabled');
  });

  it('otherwise no policy', () => {
    expect(
      reviewReason(storyline({ material: Material.LITHIUM_DISILICATE })),
    ).toBe('no_policy');
    expect(
      reviewReason(
        storyline({
          material: Material.LITHIUM_DISILICATE,
          policies: [{ ...policy3, enabled: false }],
        }),
      ),
    ).toBe('no_policy');
  });
});
