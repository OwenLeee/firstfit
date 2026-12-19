import {
  type Material,
  QcFindingType,
  RemakeOutcome,
} from '../generated/prisma/enums.js';
import type { ReasonGroup } from '../remakes/remake-rules.js';
import { DOCTOR_METRICS } from './doctor-metrics.config.js';

/**
 * A share with its counts. `raw` is k ÷ n, null when n is 0 (never NaN).
 * `adjusted` is the raw rate pulled toward the lab-wide rate (see `shrink`),
 * null when there is nothing to adjust or too few cases to compare.
 */
export type Rate = {
  k: number;
  n: number;
  raw: number | null;
  adjusted: number | null;
};

export function rate(k: number, n: number): Rate {
  return { k, n, raw: n === 0 ? null : k / n, adjusted: null };
}

/**
 * Beta-binomial shrinkage: `strength` pseudo-cases at the lab-wide rate are
 * added to the dentist's own k of n, so a small count moves only a little
 * away from the lab. Null when the lab rate is unknown.
 */
export function shrink(
  k: number,
  n: number,
  labRate: number | null,
  strength: number,
): number | null {
  if (labRate === null) return null;
  return (k + strength * labRate) / (n + strength);
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** What the metrics need to know about one case. */
export type CaseFacts = {
  scanSubmittedAt: Date;
  /** Generated history; false for a case sent in through the scanner portal. */
  synthetic: boolean;
  material: Material | null;
  /** Whether the first completed QC run raised any finding; null = no completed first run. */
  firstRunFlagged: boolean | null;
  firstRunFindingTypes: QcFindingType[];
  /** Clearance-flagged, and a run with attempt ≥ 2 exists. */
  rescanned: boolean;
  /** Clearance-flagged and guarantee EXCLUDED: the dentist's own Proceed, or one the lab recorded after a call. */
  proceededAfterFlag: boolean;
  /** Minutes from sending the decision request to the answer; null when unanswered or never sent. */
  responseMinutes: number | null;
  shipped: boolean;
  remake: {
    group: ReasonGroup;
    outcome: RemakeOutcome | null;
    decided: boolean;
  } | null;
};

export type PreventedEstimate = {
  usd: number;
  /** Clearance-flagged cases rescanned and not then sent on as is: the rescans that can have prevented a remake. */
  rescans: number;
  rate: number;
  rateSource:
    { kind: 'lab'; remade: number; proceeded: number } | { kind: 'assumed' };
  costUsd: number;
};

export type GuaranteeCostEstimate = {
  usd: number;
  covered: number;
  goodwill: number;
  costUsd: number;
};

export type NextStep =
  | { kind: 'prep_reference'; title: string; url: string }
  | { kind: 'callback_window' }
  | { kind: 'none'; reason: 'too_few' | 'nothing_stands_out' };

export type FlagMix = {
  byType: { type: QcFindingType; count: number }[];
  byMaterial: { material: Material | null; flagged: number; cases: number }[];
};

export type DoctorMetrics = {
  cases: number;
  /** Of `cases`, how many are live (sent in through the scanner portal), not generated history. */
  liveCases: number;
  tooFew: boolean;
  firstTimePass: Rate;
  clearanceFlag: Rate;
  flagMix: FlagMix;
  responseMedianMin: number | null;
  responses: number;
  rescan: Rate;
  remake: { clearance: Rate; other: Rate };
  openRemakes: number;
  prevented: PreventedEstimate;
  guaranteeCost: GuaranteeCostEstimate;
  nextStep: NextStep;
};

const FINDING_ORDER: QcFindingType[] = [
  QcFindingType.CLEARANCE,
  QcFindingType.RX_MISSING,
  QcFindingType.RX_CONFLICT,
  QcFindingType.RX_LOW_CONFIDENCE,
];

const isClearanceFlagged = (c: CaseFacts) =>
  c.firstRunFlagged === true &&
  c.firstRunFindingTypes.includes(QcFindingType.CLEARANCE);

type RateKey =
  | 'firstTimePass'
  | 'clearanceFlag'
  | 'rescan'
  | 'remakeClearance'
  | 'remakeOther';

type RateCounts = Record<RateKey, Rate>;

/** The lab's raw rates for a period: what each dentist's rates shrink toward. */
export type LabRates = Record<RateKey, number | null>;

/**
 * The lab's raw rates over its cases in a period. Computed once per request
 * and shared by every dentist, so a list does not walk the whole lab per row.
 */
export function labRates(lab: CaseFacts[]): LabRates {
  const counts = countRates(lab);
  return {
    firstTimePass: counts.firstTimePass.raw,
    clearanceFlag: counts.clearanceFlag.raw,
    rescan: counts.rescan.raw,
    remakeClearance: counts.remakeClearance.raw,
    remakeOther: counts.remakeOther.raw,
  };
}

/** The raw counted rates for one set of cases. */
function countRates(cases: CaseFacts[]): RateCounts {
  const completed = cases.filter((c) => c.firstRunFlagged !== null);
  const flagged = completed.filter(isClearanceFlagged);
  const shipped = cases.filter((c) => c.shipped);
  const remadeFor = (pred: (g: ReasonGroup) => boolean) =>
    shipped.filter((c) => c.remake !== null && pred(c.remake.group)).length;
  return {
    // Rx findings don't count against the first-time pass: only clearance does.
    firstTimePass: rate(
      completed.filter((c) => !isClearanceFlagged(c)).length,
      completed.length,
    ),
    clearanceFlag: rate(flagged.length, completed.length),
    rescan: rate(flagged.filter((c) => c.rescanned).length, flagged.length),
    remakeClearance: rate(
      remadeFor((g) => g === 'clearance'),
      shipped.length,
    ),
    // A fracture may or may not come from thin material: it counts as other.
    remakeOther: rate(
      remadeFor((g) => g !== 'clearance'),
      shipped.length,
    ),
  };
}

function flagMix(cases: CaseFacts[]): FlagMix {
  const completed = cases.filter((c) => c.firstRunFlagged !== null);
  const typeCounts = new Map<QcFindingType, number>();
  for (const c of completed) {
    for (const t of new Set(c.firstRunFindingTypes)) {
      typeCounts.set(t, (typeCounts.get(t) ?? 0) + 1);
    }
  }
  const byMaterial = new Map<
    Material | null,
    { material: Material | null; flagged: number; cases: number }
  >();
  for (const c of completed) {
    const row = byMaterial.get(c.material) ?? {
      material: c.material,
      flagged: 0,
      cases: 0,
    };
    row.cases += 1;
    if (isClearanceFlagged(c)) row.flagged += 1;
    byMaterial.set(c.material, row);
  }
  return {
    byType: FINDING_ORDER.filter((t) => typeCounts.has(t)).map((type) => ({
      type,
      count: typeCounts.get(type) ?? 0,
    })),
    byMaterial: [...byMaterial.values()],
  };
}

/**
 * The remake rate after "Proceed as is" on a clearance flag, from the lab's
 * whole history: clearance-related remakes ÷ shipped proceeded-after-flag
 * cases (a rescan can only prevent a clearance remake). Below
 * `minProceededForRate` cases the assumed rate stands in.
 */
function preventedEstimate(
  rescans: number,
  labAllTime: CaseFacts[],
): PreventedEstimate {
  const cfg = DOCTOR_METRICS;
  const proceeded = labAllTime.filter((c) => c.proceededAfterFlag && c.shipped);
  const remade = proceeded.filter(
    (c) => c.remake?.group === 'clearance',
  ).length;
  const useLab = proceeded.length >= cfg.minProceededForRate;
  const r = useLab ? remade / proceeded.length : cfg.assumedProceededRemakeRate;
  return {
    usd: rescans * r * cfg.averageRemakeCostUsd,
    rescans,
    rate: r,
    rateSource: useLab
      ? { kind: 'lab', remade, proceeded: proceeded.length }
      : { kind: 'assumed' },
    costUsd: cfg.averageRemakeCostUsd,
  };
}

/** What the lab absorbs: covered and goodwill remakes. A charged or normal remake is policy, not counted. */
function guaranteeCost(cases: CaseFacts[]): GuaranteeCostEstimate {
  const outcome = (o: RemakeOutcome) =>
    cases.filter((c) => c.remake?.outcome === o).length;
  const covered = outcome(RemakeOutcome.COVERED_BY_GUARANTEE);
  const goodwill = outcome(RemakeOutcome.WAIVED_GOODWILL);
  const costUsd = DOCTOR_METRICS.averageRemakeCostUsd;
  return { usd: (covered + goodwill) * costUsd, covered, goodwill, costUsd };
}

function nextStep(
  tooFew: boolean,
  clearanceFlag: Rate,
  labClearanceFlag: number | null,
  responseMedianMin: number | null,
  responses: number,
): NextStep {
  const cfg = DOCTOR_METRICS;
  if (tooFew) return { kind: 'none', reason: 'too_few' };
  if (
    clearanceFlag.adjusted !== null &&
    labClearanceFlag !== null &&
    labClearanceFlag > 0 &&
    clearanceFlag.adjusted >= cfg.flagRateRatioForReference * labClearanceFlag
  ) {
    return { kind: 'prep_reference', ...cfg.prepReference };
  }
  if (
    responseMedianMin !== null &&
    responseMedianMin > cfg.slowResponseMinutes &&
    responses >= cfg.minResponsesForCallback
  ) {
    return { kind: 'callback_window' };
  }
  return { kind: 'none', reason: 'nothing_stands_out' };
}

/**
 * One dentist's metrics for a period. `lab` is the lab's rates over every
 * case in the same period (`labRates`: the shrinkage target and the context
 * rates); `labAllTime` is the
 * lab's whole history (the remake rate after "Proceed as is"). Adjusted
 * rates appear only when the dentist has at least `minCases` cases.
 */
export function computeDoctorMetrics(i: {
  doctor: CaseFacts[];
  lab: LabRates;
  labAllTime: CaseFacts[];
}): DoctorMetrics {
  const cfg = DOCTOR_METRICS;
  const cases = i.doctor.length;
  const tooFew = cases < cfg.minCases;
  const own = countRates(i.doctor);
  const lab = i.lab;
  const adjust = (key: RateKey): Rate => {
    const r = own[key];
    if (tooFew || r.n === 0) return r;
    return {
      ...r,
      adjusted: shrink(r.k, r.n, lab[key], cfg.priorStrength),
    };
  };
  const clearanceFlag = adjust('clearanceFlag');
  const responseTimes = i.doctor
    .map((c) => c.responseMinutes)
    .filter((m): m is number => m !== null);
  const responseMedianMin = median(responseTimes);

  return {
    cases,
    liveCases: i.doctor.filter((c) => !c.synthetic).length,
    tooFew,
    firstTimePass: adjust('firstTimePass'),
    clearanceFlag,
    flagMix: flagMix(i.doctor),
    responseMedianMin,
    responses: responseTimes.length,
    rescan: adjust('rescan'),
    remake: {
      clearance: adjust('remakeClearance'),
      other: adjust('remakeOther'),
    },
    openRemakes: i.doctor.filter((c) => c.remake !== null && !c.remake.decided)
      .length,
    // A rescan prevents a remake only if the case was not then sent on as
    // is anyway: a rescan followed by Proceed as is is not counted.
    prevented: preventedEstimate(
      i.doctor.filter((c) => c.rescanned && !c.proceededAfterFlag).length,
      i.labAllTime,
    ),
    guaranteeCost: guaranteeCost(i.doctor),
    nextStep: nextStep(
      tooFew,
      clearanceFlag,
      lab.clearanceFlag,
      responseMedianMin,
      responseTimes.length,
    ),
  };
}
