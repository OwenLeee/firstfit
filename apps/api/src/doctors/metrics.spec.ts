import {
  Material,
  QcFindingType,
  RemakeOutcome,
} from '../generated/prisma/enums.js';
import { DOCTOR_METRICS } from './doctor-metrics.config.js';
import {
  type CaseFacts,
  computeDoctorMetrics as computeWithRates,
  labRates,
  median,
  rate,
  shrink,
} from './metrics.js';

/** The metrics as a request computes them: the lab's rates first, once. */
const computeDoctorMetrics = (i: {
  doctor: CaseFacts[];
  lab: CaseFacts[];
  labAllTime: CaseFacts[];
}) => computeWithRates({ ...i, lab: labRates(i.lab) });

const T0 = new Date('2026-10-01T09:00:00Z');

/** A completed, unflagged, unshipped case; override what a test needs. */
const fact = (over: Partial<CaseFacts> = {}): CaseFacts => ({
  scanSubmittedAt: T0,
  synthetic: true,
  material: Material.ZIRCONIA,
  firstRunFlagged: false,
  firstRunFindingTypes: [],
  rescanned: false,
  proceededAfterFlag: false,
  responseMinutes: null,
  shipped: false,
  remake: null,
  ...over,
});

const times = (n: number, f: (i: number) => CaseFacts): CaseFacts[] =>
  Array.from({ length: n }, (_, i) => f(i));

const flagged = (over: Partial<CaseFacts> = {}): CaseFacts =>
  fact({
    firstRunFlagged: true,
    firstRunFindingTypes: [QcFindingType.CLEARANCE],
    ...over,
  });

/** Lab history with `proceeded` shipped proceed-after-flag cases, `remade` of them back for clearance. */
const labWithProceeded = (proceeded: number, remade: number) =>
  times(proceeded, (i) =>
    flagged({
      proceededAfterFlag: true,
      shipped: true,
      remake:
        i < remade
          ? { group: 'clearance', outcome: null, decided: false }
          : null,
    }),
  );

describe('rate and shrink', () => {
  it('rate with n 0 is null, not NaN', () => {
    const r = rate(0, 0);
    expect(r).toEqual({ k: 0, n: 0, raw: null, adjusted: null });
  });

  it('shrink 8 of 10 toward 0.9 with strength 20 is 0.867', () => {
    expect(shrink(8, 10, 0.9, 20)).toBeCloseTo(0.8667, 4);
  });

  it('shrink toward an unknown lab rate is null', () => {
    expect(shrink(8, 10, null, 20)).toBeNull();
  });
});

describe('median', () => {
  it('median of even and odd lists', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 10])).toBe(3.5);
  });

  it('median of [] is null', () => {
    expect(median([])).toBeNull();
  });
});

describe('computeDoctorMetrics', () => {
  it('first-time pass ignores Rx findings', () => {
    const doctor = [
      fact({
        firstRunFlagged: true,
        firstRunFindingTypes: [QcFindingType.RX_MISSING],
      }),
      flagged(),
      fact(),
      // No completed first run: left out of the denominator.
      fact({ firstRunFlagged: null }),
    ];
    const m = computeDoctorMetrics({ doctor, lab: doctor, labAllTime: doctor });
    expect(m.firstTimePass.k).toBe(2);
    expect(m.firstTimePass.n).toBe(3);
    expect(m.clearanceFlag).toMatchObject({ k: 1, n: 3 });
  });

  it('prevented uses the lab rate when 20 or more proceeded', () => {
    const doctor = times(4, () => flagged({ rescanned: true }));
    const labAllTime = labWithProceeded(52, 7);
    const m = computeDoctorMetrics({ doctor, lab: doctor, labAllTime });
    expect(m.prevented.rateSource).toEqual({
      kind: 'lab',
      remade: 7,
      proceeded: 52,
    });
    expect(m.prevented.rescans).toBe(4);
    expect(m.prevented.costUsd).toBe(70);
    expect(m.prevented.usd).toBeCloseTo((4 * 7 * 70) / 52, 2);
    expect(Math.round(m.prevented.usd * 100) / 100).toBe(37.69);
  });

  it('a rescan followed by Proceed as is does not count as preventing a remake', () => {
    const doctor = [
      flagged({ rescanned: true }),
      flagged({ rescanned: true }),
      flagged({ rescanned: true, proceededAfterFlag: true }),
    ];
    const m = computeDoctorMetrics({
      doctor,
      lab: doctor,
      labAllTime: labWithProceeded(52, 7),
    });
    expect(m.prevented.rescans).toBe(2);
    expect(m.prevented.usd).toBeCloseTo((2 * 7 * 70) / 52, 6);
    // The rescan rate still counts all three rescans.
    expect(m.rescan).toMatchObject({ k: 3, n: 3 });
  });

  it('prevented falls back to the assumed 7% below 20 proceeded', () => {
    const doctor = times(4, () => flagged({ rescanned: true }));
    const labAllTime = labWithProceeded(19, 10);
    const m = computeDoctorMetrics({ doctor, lab: doctor, labAllTime });
    expect(m.prevented.rateSource).toEqual({ kind: 'assumed' });
    expect(m.prevented.rate).toBe(0.07);
    expect(m.prevented.usd).toBeCloseTo(4 * 0.07 * 70, 6);
  });

  it('prevented counts only shipped proceeded cases and clearance remakes', () => {
    const labAllTime = [
      ...labWithProceeded(20, 2),
      // Not shipped yet: not in the denominator.
      flagged({ proceededAfterFlag: true }),
      // A fracture after a proceed is not a clearance remake.
      flagged({
        proceededAfterFlag: true,
        shipped: true,
        remake: { group: 'fracture', outcome: null, decided: false },
      }),
    ];
    const m = computeDoctorMetrics({
      doctor: [],
      lab: [],
      labAllTime,
    });
    expect(m.prevented.rateSource).toEqual({
      kind: 'lab',
      remade: 2,
      proceeded: 21,
    });
  });

  it('guarantee cost counts covered and goodwill only', () => {
    const remade = (outcome: RemakeOutcome) =>
      fact({
        shipped: true,
        remake: { group: 'clearance', outcome, decided: true },
      });
    const doctor = [
      remade(RemakeOutcome.COVERED_BY_GUARANTEE),
      remade(RemakeOutcome.COVERED_BY_GUARANTEE),
      remade(RemakeOutcome.WAIVED_GOODWILL),
      remade(RemakeOutcome.CHARGED_PER_POLICY),
      remade(RemakeOutcome.CHARGED_PER_POLICY),
      remade(RemakeOutcome.CHARGED_PER_POLICY),
      remade(RemakeOutcome.NORMAL_REMAKE),
    ];
    const m = computeDoctorMetrics({ doctor, lab: doctor, labAllTime: doctor });
    expect(m.guaranteeCost).toEqual({
      usd: 210,
      covered: 2,
      goodwill: 1,
      costUsd: 70,
    });
  });

  it('below 20 cases: tooFew, no adjusted values, next step none/too_few', () => {
    const doctor = times(12, (i) =>
      i < 10 ? flagged({ responseMinutes: 300 }) : fact(),
    );
    const lab = [...doctor, ...times(200, () => fact())];
    const m = computeDoctorMetrics({ doctor, lab, labAllTime: lab });
    expect(m.cases).toBe(12);
    expect(m.tooFew).toBe(true);
    expect(m.firstTimePass).toEqual({
      k: 2,
      n: 12,
      raw: 2 / 12,
      adjusted: null,
    });
    expect(m.clearanceFlag.adjusted).toBeNull();
    expect(m.rescan.adjusted).toBeNull();
    expect(m.remake.clearance.adjusted).toBeNull();
    expect(m.remake.other.adjusted).toBeNull();
    expect(m.nextStep).toEqual({ kind: 'none', reason: 'too_few' });
  });

  it('high clearance flag rate suggests the prep reference', () => {
    // 15 of 40 flagged against a lab rate of 10%: adjusted (15 + 2) / 60 = 28%.
    const doctor = times(40, (i) => (i < 15 ? flagged() : fact()));
    const lab = [
      ...doctor,
      ...times(460, (i) => (i < 35 ? flagged() : fact())),
    ];
    const m = computeDoctorMetrics({ doctor, lab, labAllTime: lab });
    expect(m.tooFew).toBe(false);
    expect(m.clearanceFlag.adjusted).toBeCloseTo(17 / 60, 6);
    expect(m.nextStep).toEqual({
      kind: 'prep_reference',
      title: DOCTOR_METRICS.prepReference.title,
      url: DOCTOR_METRICS.prepReference.url,
    });
  });

  it('slow median suggests a callback window', () => {
    const doctor = times(30, (i) =>
      fact({ responseMinutes: i < 12 ? 90 + i : null }),
    );
    const lab = [...doctor, ...times(100, () => fact())];
    const m = computeDoctorMetrics({ doctor, lab, labAllTime: lab });
    expect(m.responses).toBe(12);
    expect(m.responseMedianMin).toBe(95.5);
    expect(m.nextStep).toEqual({ kind: 'callback_window' });
  });

  it('a dentist who meets both rules gets the prep reference first', () => {
    // 15 of 40 flagged against a lab rate of 10%, and slow answers.
    const doctor = times(40, (i) =>
      i < 15
        ? flagged({ responseMinutes: 200 })
        : fact({ responseMinutes: 200 }),
    );
    const lab = [
      ...doctor,
      ...times(460, (i) => (i < 35 ? flagged() : fact())),
    ];
    const m = computeDoctorMetrics({ doctor, lab, labAllTime: lab });
    expect(m.responses).toBe(40);
    expect(m.responseMedianMin).toBe(200);
    expect(m.nextStep.kind).toBe('prep_reference');
  });

  it('a lab flag rate of 0 gives no prep reference', () => {
    // Nobody in the lab is flagged; this dentist answers slowly.
    const doctor = times(30, () => fact({ responseMinutes: 120 }));
    const lab = [...doctor, ...times(100, () => fact())];
    const m = computeDoctorMetrics({ doctor, lab, labAllTime: lab });
    expect(m.clearanceFlag.raw).toBe(0);
    expect(m.nextStep).toEqual({ kind: 'callback_window' });
    const quick = times(30, () => fact({ responseMinutes: 5 }));
    const q = computeDoctorMetrics({
      doctor: quick,
      lab: [...quick, ...lab],
      labAllTime: lab,
    });
    expect(q.nextStep).toEqual({ kind: 'none', reason: 'nothing_stands_out' });
  });

  it('a slow median on fewer than 10 responses suggests nothing', () => {
    const doctor = times(30, (i) =>
      fact({ responseMinutes: i < 9 ? 200 : null }),
    );
    const m = computeDoctorMetrics({ doctor, lab: doctor, labAllTime: doctor });
    expect(m.nextStep).toEqual({ kind: 'none', reason: 'nothing_stands_out' });
  });

  it('otherwise nothing stands out', () => {
    const doctor = times(30, (i) =>
      i < 3 ? flagged({ responseMinutes: 10 }) : fact(),
    );
    const lab = [
      ...doctor,
      ...times(300, (i) => (i < 30 ? flagged() : fact())),
    ];
    const m = computeDoctorMetrics({ doctor, lab, labAllTime: lab });
    expect(m.nextStep).toEqual({ kind: 'none', reason: 'nothing_stands_out' });
  });

  it('a dentist with no flags, no decisions and no shipped cases has null rates and 0 estimates', () => {
    const doctor = times(25, () => fact());
    const m = computeDoctorMetrics({ doctor, lab: doctor, labAllTime: doctor });
    expect(m.tooFew).toBe(false);
    expect(m.clearanceFlag).toMatchObject({ k: 0, n: 25, raw: 0 });
    expect(m.rescan).toEqual({ k: 0, n: 0, raw: null, adjusted: null });
    expect(m.remake.clearance).toEqual({
      k: 0,
      n: 0,
      raw: null,
      adjusted: null,
    });
    expect(m.remake.other).toEqual({ k: 0, n: 0, raw: null, adjusted: null });
    expect(m.responseMedianMin).toBeNull();
    expect(m.responses).toBe(0);
    expect(m.openRemakes).toBe(0);
    expect(m.prevented.usd).toBe(0);
    expect(m.guaranteeCost.usd).toBe(0);
    for (const value of [
      m.firstTimePass.raw,
      m.firstTimePass.adjusted,
      m.clearanceFlag.adjusted,
    ]) {
      expect(Number.isFinite(value)).toBe(true);
    }
  });

  it('a period with no cases has null rates everywhere', () => {
    const m = computeDoctorMetrics({ doctor: [], lab: [], labAllTime: [] });
    expect(m.cases).toBe(0);
    expect(m.tooFew).toBe(true);
    expect(m.firstTimePass).toEqual({ k: 0, n: 0, raw: null, adjusted: null });
    expect(m.clearanceFlag.raw).toBeNull();
    expect(m.prevented.usd).toBe(0);
    expect(m.flagMix).toEqual({ byType: [], byMaterial: [] });
  });

  it('flag mix counts first-run findings by type and clearance flags by material', () => {
    const doctor = [
      flagged({ material: Material.ZIRCONIA }),
      flagged({
        material: Material.PFM,
        firstRunFindingTypes: [
          QcFindingType.CLEARANCE,
          QcFindingType.RX_CONFLICT,
        ],
      }),
      fact({ material: Material.ZIRCONIA }),
      fact({ material: null }),
    ];
    const m = computeDoctorMetrics({ doctor, lab: doctor, labAllTime: doctor });
    expect(m.flagMix.byType).toEqual([
      { type: QcFindingType.CLEARANCE, count: 2 },
      { type: QcFindingType.RX_CONFLICT, count: 1 },
    ]);
    expect(m.flagMix.byMaterial).toEqual([
      { material: Material.ZIRCONIA, flagged: 1, cases: 2 },
      { material: Material.PFM, flagged: 1, cases: 1 },
      { material: null, flagged: 0, cases: 1 },
    ]);
  });

  it('rescans and remakes count against flagged and shipped cases', () => {
    const doctor = [
      flagged({ rescanned: true }),
      flagged({ proceededAfterFlag: true, shipped: true }),
      fact({
        shipped: true,
        remake: { group: 'fracture', outcome: null, decided: false },
      }),
      fact({
        shipped: true,
        remake: {
          group: 'clearance',
          outcome: RemakeOutcome.WAIVED_GOODWILL,
          decided: true,
        },
      }),
      fact({ shipped: true }),
    ];
    const m = computeDoctorMetrics({ doctor, lab: doctor, labAllTime: doctor });
    expect(m.rescan).toMatchObject({ k: 1, n: 2 });
    expect(m.remake.clearance).toMatchObject({ k: 1, n: 4 });
    expect(m.remake.other).toMatchObject({ k: 1, n: 4 });
    expect(m.openRemakes).toBe(1);
  });
});

describe('DOCTOR_METRICS', () => {
  it('assumes a 7% remake rate after Proceed as is', () => {
    expect(DOCTOR_METRICS.assumedProceededRemakeRate).toBe(0.07);
    expect(DOCTOR_METRICS.minCases).toBe(20);
  });
});
