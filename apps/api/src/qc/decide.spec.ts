import { Material, Severity } from '../generated/prisma/enums.js';
import { decideOutcome, type DecideInput, thresholdRange } from './decide.js';

const THRESHOLDS = {
  [Material.ZIRCONIA]: 1.0,
  [Material.LITHIUM_DISILICATE]: 1.5,
  [Material.PFM]: 1.5,
  [Material.FULL_METAL]: 1.0,
};

const input = (over: Partial<DecideInput>): DecideInput => ({
  minClearanceMm: 1.0,
  resolvedMaterial: Material.ZIRCONIA,
  candidateMaterials: [],
  thresholds: { [Material.ZIRCONIA]: 1.0 },
  fallbackThresholdMm: 1.0,
  ...over,
});

describe('decideOutcome', () => {
  it('flags resolved zirconia below its threshold as MEDIUM', () => {
    expect(decideOutcome(input({ minClearanceMm: 0.6 }))).toEqual({
      kind: 'flagged',
      thresholdMm: 1.0,
      severity: Severity.MEDIUM,
    });
  });

  it('rates a clearance under half the threshold HIGH', () => {
    expect(decideOutcome(input({ minClearanceMm: 0.4 }))).toEqual({
      kind: 'flagged',
      thresholdMm: 1.0,
      severity: Severity.HIGH,
    });
  });

  it('passes above the threshold', () => {
    expect(decideOutcome(input({ minClearanceMm: 1.2 }))).toEqual({
      kind: 'passed',
      thresholdMm: 1.0,
      severity: null,
    });
  });

  it('passes at exactly the threshold', () => {
    expect(decideOutcome(input({ minClearanceMm: 1.0 })).kind).toBe('passed');
  });

  it('uses the fallback when the material has no threshold', () => {
    expect(
      decideOutcome(
        input({
          minClearanceMm: 0.7,
          resolvedMaterial: Material.OTHER,
          fallbackThresholdMm: 0.8,
        }),
      ),
    ).toEqual({ kind: 'flagged', thresholdMm: 0.8, severity: Severity.MEDIUM });
  });

  it('flags an unresolved case below the lowest candidate threshold', () => {
    expect(
      decideOutcome(
        input({
          minClearanceMm: 0.6,
          resolvedMaterial: null,
          candidateMaterials: [Material.ZIRCONIA, Material.LITHIUM_DISILICATE],
          thresholds: THRESHOLDS,
        }),
      ),
    ).toEqual({ kind: 'flagged', thresholdMm: 1.0, severity: Severity.MEDIUM });
  });

  it('sends an unresolved case that clears the lowest candidate to Rx review', () => {
    expect(
      decideOutcome(
        input({
          minClearanceMm: 1.2,
          resolvedMaterial: null,
          candidateMaterials: [Material.ZIRCONIA, Material.LITHIUM_DISILICATE],
          thresholds: THRESHOLDS,
        }),
      ),
    ).toEqual({ kind: 'rx_review', thresholdMm: null, severity: null });
  });

  it('uses every material with a threshold when there are no candidates', () => {
    const unresolved = (minClearanceMm: number, thresholds = THRESHOLDS) =>
      decideOutcome(
        input({
          minClearanceMm,
          resolvedMaterial: null,
          candidateMaterials: [],
          thresholds,
        }),
      );

    expect(unresolved(0.9)).toMatchObject({
      kind: 'flagged',
      thresholdMm: 1.0,
    });
    expect(unresolved(1.2).kind).toBe('rx_review');
    // Lowest of all listed thresholds, not just zirconia's.
    expect(
      unresolved(1.1, {
        [Material.LITHIUM_DISILICATE]: 1.5,
        [Material.PFM]: 1.2,
      } as typeof THRESHOLDS),
    ).toMatchObject({ kind: 'flagged', thresholdMm: 1.2 });
  });
});

describe('thresholdRange', () => {
  it("spans the candidate materials' thresholds", () => {
    expect(
      thresholdRange(
        [Material.ZIRCONIA, Material.LITHIUM_DISILICATE],
        THRESHOLDS,
      ),
    ).toEqual({ min: 1.0, max: 1.5 });
    expect(
      thresholdRange([Material.ZIRCONIA, Material.FULL_METAL], THRESHOLDS),
    ).toEqual({ min: 1.0, max: 1.0 });
  });

  it('spans every lab threshold when there are no candidates', () => {
    expect(thresholdRange([], { ...THRESHOLDS, [Material.PFM]: 2.0 })).toEqual({
      min: 1.0,
      max: 2.0,
    });
  });

  it('skips a candidate without a threshold, and is null when none has one', () => {
    expect(thresholdRange([Material.OTHER, Material.PFM], THRESHOLDS)).toEqual({
      min: 1.5,
      max: 1.5,
    });
    expect(thresholdRange([Material.OTHER], THRESHOLDS)).toBeNull();
    expect(thresholdRange([], {})).toBeNull();
  });
});
