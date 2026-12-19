/**
 * Synthetic case history: about six months of shipped cases for the lab, so
 * the per-dentist figures have something to count. Pure and deterministic:
 * the same seed gives the same cases, shifted to the given anchor (the time
 * of the seed). Every draw is relative to the anchor, so the figures do not
 * depend on the day it runs.
 *
 * Rules (the README's "Synthetic history" section repeats them):
 * - 2,000 cases from the 30 dentists in doctors.ts, all `synthetic: true`,
 *   scans submitted between anchor - 182 d and anchor - 25 d. Each dentist's
 *   count is their share of the case weights (Haddad is pinned at 12).
 * - Every row is back-dated: case, run, finding, decision, event and remake
 *   times are set here and follow the events that record them; nothing is
 *   left to a database default.
 * - Material: zirconia 60%, lithium disilicate 25%, PFM 10%, full metal 5%,
 *   thresholds as the seeded lab's (1.0 mm; 1.5 mm for lithium disilicate
 *   and PFM). A case is clearance-flagged with its dentist's flag rate, x1.6
 *   for lithium disilicate and PFM; the measured minimum is drawn below the
 *   threshold when flagged and above it otherwise. About 15% are flagged,
 *   high on purpose so every dentist has flagged cases to count.
 * - A flagged zirconia case is sent at once under auto-send policy #3; any
 *   other material goes through technician review first. The dentist
 *   answers Rescan now 60%, Proceed as is 30%, Call me 10%, after a
 *   log-normal time around their median (10% take 2-20 h). A Call me case
 *   waits in follow-up until the lab records the call 1-3 days later:
 *   rescan or proceed, half each. A rescan brings a second run that passes
 *   90% of the time; otherwise the dentist proceeds. Proceed as is excludes
 *   the clearance guarantee for that finding; a pass makes the case eligible.
 * - Every case ships 4-11 days after its last QC (drawn 4-10, then moved
 *   to an office-hours time up to a day later) and before anchor - 22 d
 *   (the walkthrough case ships at anchor - 21 d and stays the newest).
 *   Scans arrive and cases ship between 08:00 and 18:00 local time; the
 *   steps in between keep their drawn offsets.
 * - Remakes, logged 7-40 days after shipping: a clearance-related remake on
 *   7% of the cases shipped after Proceed as is on a clearance flag
 *   (PROCEEDED_REMAKE_RATE, picked as a fixed share), 0.5% on the others;
 *   other reasons at the dentist's rate (margin or seating, contacts, shade,
 *   fracture, other). The lab follows the suggestion 85% of the time, waives
 *   as goodwill 10%, chooses another outcome with a note 5%; where the
 *   technician judges, the four outcomes are equally likely, always with a
 *   note. Every remake is decided, so no history case waits for the lab.
 * - At least one clearance remake is on a proceed the lab recorded after a
 *   call (the technician judges it).
 * - 2% of remakes (at least one) are on cases with no QC run at all, checked
 *   by hand outside FirstFit (QC_OUTSIDE_FIRSTFIT); at least one of them is
 *   remade for a clearance reason.
 * - Every case passes `verifyCaseLog`: the status is the last event's, and
 *   each sent decision's hash is the one its sending event recorded.
 */
import { createHash } from 'node:crypto';
import { QC_OUTSIDE_FIRSTFIT } from '../cases/timeline.js';
import { localDate, toStoredDate } from '../dates.js';
import type {
  Case,
  Decision,
  QcFinding,
  QcRun,
  Remake,
} from '../generated/prisma/client.js';
import {
  ApprovalMode,
  CaseStatus,
  DecidedBy,
  DecisionChoice,
  DecisionStatus,
  FieldSource,
  GuaranteeStatus,
  Material,
  QcFindingType,
  RemakeOutcome,
  RemakeReason,
  Severity,
} from '../generated/prisma/enums.js';
import {
  buildEventChain,
  type ChainStep,
  type EventRow,
} from '../cases/event-chain.js';
import { computeDecisionHash } from '../decisions/decision-hash.js';
import { MAGIC_LINK_TTL_HOURS } from '../decisions/magic-link.js';
import { optionLabel } from '../decisions/option-labels.js';
import { REFERENCE_IDS } from '../reference/reference-data.js';
import {
  isOverride,
  noteRequired,
  REASON_GROUP,
  type SuggestionBasis,
  suggestedOutcome,
  suggestGuarantee,
} from '../remakes/remake-rules.js';
import { HISTORY_DOCTORS, type HistoryDoctor } from './doctors.js';
import { atLocalTime, nextLocalDay } from './local-time.js';
import {
  between,
  chance,
  lognormalMinutes,
  mulberry32,
  pick,
  pickWeighted,
  type Rng,
  uuidFrom,
} from './rng.js';

export const HISTORY_SEED = 20261218;

export { QC_OUTSIDE_FIRSTFIT };
export const HISTORY_CASES = 2000;
/**
 * Share of cases shipped after Proceed as is on a clearance flag that come
 * back with a clearance-related remake; the same 7% the dentist page assumes.
 */
export const PROCEEDED_REMAKE_RATE = 0.07;
/** Clearance-related remakes on every other case with a QC record. */
const OTHER_CLEARANCE_REMAKE_RATE = 0.005;
/** Share of remakes on cases with no QC run at all. */
const NO_RECORD_SHARE = 0.02;
/** The lab's excluded-remake charge, as seeded. */
const POLICY_CHARGE_RATE_PCT = 50;

export type HistoryPlan = {
  doctors: readonly HistoryDoctor[];
  cases: Case[];
  runs: QcRun[];
  findings: QcFinding[];
  decisions: Decision[];
  events: EventRow[];
  remakes: Remake[];
};

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const STAFF = ['M. Ortiz', 'J. Park'] as const;
const ACTOR: Record<DecidedBy, string> = {
  [DecidedBy.DENTIST]: 'dentist',
  [DecidedBy.ASSISTANT]: 'assistant',
};

const MATERIALS: readonly (readonly [Material, number])[] = [
  [Material.ZIRCONIA, 0.6],
  [Material.LITHIUM_DISILICATE, 0.25],
  [Material.PFM, 0.1],
  [Material.FULL_METAL, 0.05],
];
/** The seeded lab's thresholds (reference-data.ts). */
const THRESHOLD_MM: Partial<Record<Material, number>> = {
  [Material.ZIRCONIA]: 1.0,
  [Material.LITHIUM_DISILICATE]: 1.5,
  [Material.PFM]: 1.5,
  [Material.FULL_METAL]: 1.0,
};
/** How the Rx form names each material. */
const RX_MATERIAL: Partial<Record<Material, string>> = {
  [Material.ZIRCONIA]: 'zirconia',
  [Material.LITHIUM_DISILICATE]: 'e.max',
  [Material.PFM]: 'PFM',
  [Material.FULL_METAL]: 'full metal',
};
/** The engine's display names (engine/rx/vocab.py). */
const MESSAGE_MATERIAL: Partial<Record<Material, string>> = {
  [Material.ZIRCONIA]: 'zirconia',
  [Material.LITHIUM_DISILICATE]: 'lithium disilicate (e.max)',
  [Material.PFM]: 'PFM',
  [Material.FULL_METAL]: 'full-metal',
};
const TEETH = [
  14, 15, 16, 17, 24, 25, 26, 27, 34, 35, 36, 37, 44, 45, 46, 47,
] as const;
const SHADES = ['A1', 'A2', 'A2', 'A3', 'A3.5', 'B1', 'B2', 'C1'] as const;

const CLEARANCE_REASONS: readonly (readonly [RemakeReason, number])[] = [
  [RemakeReason.TOO_THIN_OR_PERFORATED, 0.6],
  [RemakeReason.HIGH_OCCLUSION, 0.4],
];
const OTHER_REASONS: readonly (readonly [RemakeReason, number])[] = [
  [RemakeReason.MARGIN_OR_SEATING, 0.35],
  [RemakeReason.CONTACTS, 0.25],
  [RemakeReason.SHADE, 0.2],
  [RemakeReason.FRACTURE, 0.1],
  [RemakeReason.OTHER, 0.1],
];
const REMAKE_NOTE: Record<RemakeReason, string> = {
  [RemakeReason.TOO_THIN_OR_PERFORATED]:
    'Perforated during adjustment at seating',
  [RemakeReason.HIGH_OCCLUSION]: 'Heavy occlusal adjustment needed at seating',
  [RemakeReason.MARGIN_OR_SEATING]: 'Open margin at try-in',
  [RemakeReason.CONTACTS]: 'Light contact on the distal',
  [RemakeReason.SHADE]: 'Shade lighter than the neighbouring teeth',
  [RemakeReason.FRACTURE]: 'Fractured a few weeks after seating',
  [RemakeReason.OTHER]: 'The patient asked for a different shape',
};
const JUDGED_NOTE: Record<RemakeOutcome, string> = {
  [RemakeOutcome.COVERED_BY_GUARANTEE]:
    'Reviewed the record; treated as covered',
  [RemakeOutcome.CHARGED_PER_POLICY]:
    'Reviewed the record; charged at the policy rate',
  [RemakeOutcome.WAIVED_GOODWILL]: 'Reviewed the record; waived as goodwill',
  [RemakeOutcome.NORMAL_REMAKE]:
    'Reviewed the record; handled as a normal remake',
};
const GOODWILL_NOTE = 'Long-standing practice; waived as goodwill this time';
const OTHER_OUTCOME_NOTE = 'Agreed a different outcome with the practice';
const FOLLOW_UP_NOTE = {
  RESCAN: 'Agreed on the call: rescan this week',
  PROCEED: 'Agreed on the call: proceed as is with the current prep',
} as const;

/** The message a history decision was sent with; mirrors the engine's template. */
export function historyMessage(
  fdi: number,
  measuredMm: number,
  thresholdMm: number,
  material: Material,
  findingId: string,
) {
  const name = MESSAGE_MATERIAL[material] ?? 'another material';
  return {
    subject: `Tooth ${fdi}: occlusal clearance below ${thresholdMm.toFixed(1)} mm — your choice`,
    body:
      `The scan for tooth ${fdi} shows ${measuredMm.toFixed(2)} mm of occlusal clearance at the ` +
      `marked point. For ${name} we need at least ${thresholdMm.toFixed(1)} mm. If the patient is ` +
      'still in the chair, a quick rescan after adjusting the prep keeps the delivery date. ' +
      'You can also proceed as is.',
    options: [
      {
        key: 'rescan',
        label: optionLabel('rescan'),
        consequence:
          'Delivery date unchanged if the rescan arrives within 24 hours.',
      },
      {
        key: 'proceed',
        label: optionLabel('proceed'),
        consequence: `We start the design now. The occlusal clearance guarantee won't apply to tooth ${fdi}.`,
      },
      {
        key: 'call_me',
        label: optionLabel('call_me'),
        consequence: 'A technician calls you to discuss.',
      },
    ],
    cited_findings: [findingId],
  };
}

// ---------------------------------------------------------------------------
// Draws. Everything random is drawn here, as offsets from the scan time, so
// the anchor only shifts the result.

type RunDraw = {
  flagged: boolean;
  measuredMm: number;
  point: [number, number, number];
  engineMs: number;
  /** Clearance job queued -> done. */
  runMs: number;
};

type DecisionDraw = {
  /** Technician review before sending: who and how long; null = auto-sent. */
  review: { by: string; delayMs: number } | null;
  choice: DecisionChoice;
  decidedBy: DecidedBy;
  responseMs: number;
};

type FollowUpDraw = {
  outcome: 'RESCAN' | 'PROCEED';
  by: string;
  delayMs: number;
};

type CaseDraw = {
  id: string;
  doctor: HistoryDoctor;
  material: Material;
  thresholdMm: number;
  toothFdi: number;
  shade: string;
  roiCenter: [number, number, number];
  intakeMs: number;
  noRecord: boolean;
  run1: RunDraw;
  first: DecisionDraw | null;
  followUp: FollowUpDraw | null;
  /** Rescan arrives after this long; run2 is its result. */
  rescanDelayMs: number;
  run2: RunDraw | null;
  second: DecisionDraw | null;
  shipDays: number;
  shippedBy: string;
  /** Fraction of the allowed scan window the scan falls at. */
  scanAt: number;
  ids: Record<
    'run1' | 'run2' | 'finding1' | 'finding2' | 'decision1' | 'decision2',
    string
  > & { files: string[] };
};

type RemakeDraw = {
  id: string;
  reason: RemakeReason;
  logDays: number;
  requestedDaysBack: number;
  loggedBy: string;
  note: string;
  decideMs: number;
  decidedBy: string;
  outcomeRoll: number;
  outcomePick: number;
};

const r2 = (x: number) => Math.round(x * 100) / 100;

/** The top of the clearance ruler; passing draws stay below it. */
const MAX_DRAWN_MM = 2.0;

function drawRun(
  rng: Rng,
  thresholdMm: number,
  flagged: boolean,
  center: [number, number, number],
): RunDraw {
  // A pass spreads from just over the threshold up to 1.7 times it, but
  // stays under the top of the 0-2.0 mm ruler the pages draw rather than
  // being cut off at it.
  const passTop = Math.min(thresholdMm * 1.7, MAX_DRAWN_MM - 0.01);
  let measuredMm = flagged
    ? r2(thresholdMm * between(rng, 0.4, 0.97))
    : r2(between(rng, thresholdMm * 1.03, passTop));
  if (flagged && measuredMm >= thresholdMm) measuredMm = r2(thresholdMm - 0.01);
  if (!flagged && measuredMm < thresholdMm) measuredMm = thresholdMm;
  const point: [number, number, number] = [
    r2(center[0] + between(rng, -2, 2)),
    r2(center[1] + between(rng, -2, 2)),
    r2(center[2] + between(rng, -1, 1)),
  ];
  const engineMs = Math.round(between(rng, 300, 900));
  return {
    flagged,
    measuredMm,
    point,
    engineMs,
    runMs: engineMs + Math.round(between(rng, 1, 4) * SECOND),
  };
}

function drawDecision(
  rng: Rng,
  doctor: HistoryDoctor,
  material: Material,
  choice: DecisionChoice | null,
): DecisionDraw {
  const review =
    material === Material.ZIRCONIA
      ? null
      : {
          by: pick(rng, STAFF),
          delayMs: Math.round(between(rng, 5, 90) * MINUTE),
        };
  const c =
    choice ??
    pickWeighted(rng, [
      [DecisionChoice.RESCAN, 0.6],
      [DecisionChoice.PROCEED, 0.3],
      [DecisionChoice.CALL_ME, 0.1],
    ]);
  const decidedBy = chance(rng, 0.8) ? DecidedBy.DENTIST : DecidedBy.ASSISTANT;
  const slow = chance(rng, 0.1);
  const slowMin = between(rng, 2 * 60, 20 * 60);
  const typicalMin = lognormalMinutes(
    rng,
    doctor.profile.responseMedianMin,
    1.0,
  );
  // Answered before the link runs out.
  const minutes = Math.min(
    Math.max(slow ? slowMin : typicalMin, 1),
    MAGIC_LINK_TTL_HOURS * 60 - 30,
  );
  return {
    review,
    choice: c,
    decidedBy,
    responseMs: Math.round(minutes * MINUTE),
  };
}

function drawCase(rng: Rng, doctor: HistoryDoctor): CaseDraw {
  const id = uuidFrom(rng);
  const material = pickWeighted(rng, MATERIALS);
  const thresholdMm = THRESHOLD_MM[material]!;
  const toothFdi = pick(rng, TEETH);
  const shade = pick(rng, SHADES);
  const roiCenter: [number, number, number] = [
    r2(between(rng, -30, 30)),
    r2(between(rng, -30, 30)),
    r2(between(rng, -8, 8)),
  ];
  const intakeMs = Math.round(between(rng, 5, 40) * SECOND);
  const highThreshold =
    material === Material.LITHIUM_DISILICATE || material === Material.PFM;
  const flagRate = Math.min(
    1,
    doctor.profile.clearanceFlagRate * (highThreshold ? 1.6 : 1),
  );
  const run1 = drawRun(rng, thresholdMm, chance(rng, flagRate), roiCenter);

  let first: DecisionDraw | null = null;
  let followUp: FollowUpDraw | null = null;
  let run2: RunDraw | null = null;
  let second: DecisionDraw | null = null;
  const rescanDelayMs = Math.round(between(rng, 2 * HOUR, 2 * DAY));
  if (run1.flagged) {
    first = drawDecision(rng, doctor, material, null);
    if (first.choice === DecisionChoice.CALL_ME) {
      followUp = {
        outcome: chance(rng, 0.5) ? 'RESCAN' : 'PROCEED',
        by: pick(rng, STAFF),
        delayMs: Math.round(between(rng, 1, 3) * DAY),
      };
    }
    const rescans =
      first.choice === DecisionChoice.RESCAN || followUp?.outcome === 'RESCAN';
    if (rescans) {
      run2 = drawRun(rng, thresholdMm, !chance(rng, 0.9), roiCenter);
      if (run2.flagged)
        second = drawDecision(rng, doctor, material, DecisionChoice.PROCEED);
    }
  }
  const shipDays = between(rng, 4, 10);
  const shippedBy = pick(rng, STAFF);
  const scanAt = rng();
  const ids = {
    run1: uuidFrom(rng),
    run2: uuidFrom(rng),
    finding1: uuidFrom(rng),
    finding2: uuidFrom(rng),
    decision1: uuidFrom(rng),
    decision2: uuidFrom(rng),
    files: [uuidFrom(rng), uuidFrom(rng), uuidFrom(rng), uuidFrom(rng)],
  };
  return {
    id,
    doctor,
    material,
    thresholdMm,
    toothFdi,
    shade,
    roiCenter,
    intakeMs,
    noRecord: false,
    run1,
    first,
    followUp,
    rescanDelayMs,
    run2,
    second,
    shipDays,
    shippedBy,
    scanAt,
    ids,
  };
}

/** Whether the case ships after a Proceed as is on a clearance flag. */
function proceeded(d: CaseDraw): boolean {
  return (
    d.first?.choice === DecisionChoice.PROCEED ||
    d.followUp?.outcome === 'PROCEED' ||
    d.second !== null
  );
}

/** Each dentist's case count: Haddad pinned, the rest by weight (largest remainder). */
function caseCounts(
  doctors: readonly HistoryDoctor[],
  total: number,
): number[] {
  const pinned = doctors.reduce((s, d) => s + (d.profile.fixedCases ?? 0), 0);
  const weight = doctors.reduce(
    (s, d) =>
      s + (d.profile.fixedCases === undefined ? d.profile.caseWeight : 0),
    0,
  );
  const raw = doctors.map(
    (d) =>
      d.profile.fixedCases ??
      ((total - pinned) * d.profile.caseWeight) / weight,
  );
  const counts = raw.map(Math.floor);
  const order = raw
    .map((x, i) => ({ i, rest: x - Math.floor(x) }))
    .filter(({ i }) => doctors[i].profile.fixedCases === undefined)
    .sort((a, b) => b.rest - a.rest || a.i - b.i);
  let missing = total - counts.reduce((s, n) => s + n, 0);
  for (const { i } of order) {
    if (missing === 0) break;
    counts[i] += 1;
    missing -= 1;
  }
  return counts;
}

/** k distinct items, drawn without replacement. */
function sample<T>(rng: Rng, items: readonly T[], k: number): T[] {
  const a = [...items];
  for (let i = 0; i < Math.min(k, a.length); i++) {
    const j = i + Math.floor(rng() * (a.length - i));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, k);
}

function drawRemake(
  rng: Rng,
  reasons: readonly (readonly [RemakeReason, number])[],
): RemakeDraw {
  const reason = pickWeighted(rng, reasons);
  return {
    id: uuidFrom(rng),
    reason,
    logDays: rng(),
    requestedDaysBack: Math.floor(rng() * 3),
    loggedBy: pick(rng, STAFF),
    note: chance(rng, 0.7) ? REMAKE_NOTE[reason] : '',
    decideMs: Math.round(between(rng, 1 * HOUR, 3 * DAY)),
    decidedBy: pick(rng, STAFF),
    outcomeRoll: rng(),
    outcomePick: rng(),
  };
}

// ---------------------------------------------------------------------------
// Rows.

type Rows = Omit<HistoryPlan, 'doctors'>;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export function generateHistory(opts: {
  anchor: Date;
  labId: string;
  seed?: number;
}): HistoryPlan {
  const rng = mulberry32(opts.seed ?? HISTORY_SEED);
  const counts = caseCounts(HISTORY_DOCTORS, HISTORY_CASES);
  const draws: CaseDraw[] = [];
  for (const [i, doctor] of HISTORY_DOCTORS.entries()) {
    for (let n = 0; n < counts[i]; n++) draws.push(drawCase(rng, doctor));
  }

  // Remakes: a fixed 7% of the proceeded cases, then the rarer ones.
  const remakes = new Map<string, RemakeDraw>();
  const proceededCases = draws.filter(proceeded);
  const quota = Math.round(PROCEEDED_REMAKE_RATE * proceededCases.length);
  const picked = sample(rng, proceededCases, quota);
  // At least one clearance remake on a proceed the lab recorded after a call.
  const labProceeded = (d: CaseDraw) => d.followUp?.outcome === 'PROCEED';
  if (picked.length > 0 && !picked.some(labProceeded)) {
    const swap = proceededCases.find(labProceeded);
    if (swap) picked[picked.length - 1] = swap;
  }
  const chosen = new Set(picked.map((d) => d.id));
  for (const d of draws) {
    if (chosen.has(d.id)) {
      remakes.set(d.id, drawRemake(rng, CLEARANCE_REASONS));
    } else if (!proceeded(d) && chance(rng, OTHER_CLEARANCE_REMAKE_RATE)) {
      remakes.set(d.id, drawRemake(rng, CLEARANCE_REASONS));
    } else if (chance(rng, d.doctor.profile.otherRemakeRate)) {
      remakes.set(d.id, drawRemake(rng, OTHER_REASONS));
    }
  }
  // Cases with no QC run: taken from remade cases that passed, at least one
  // of them remade for a clearance reason.
  const noRecordPool = draws.filter(
    (d) => !d.run1.flagged && remakes.has(d.id),
  );
  const noRecordCount = Math.max(1, Math.round(NO_RECORD_SHARE * remakes.size));
  const noRecord = sample(rng, noRecordPool, noRecordCount);
  const clearanceRemade = (d: CaseDraw) =>
    REASON_GROUP[remakes.get(d.id)!.reason] === 'clearance';
  if (noRecord.length > 0 && !noRecord.some(clearanceRemade)) {
    const swap = noRecordPool.find(clearanceRemade);
    if (swap) noRecord[noRecord.length - 1] = swap;
    else remakes.get(noRecord[0].id)!.reason = CLEARANCE_REASONS[0][0];
  }
  for (const d of noRecord) d.noRecord = true;

  const rows: Rows = {
    cases: [],
    runs: [],
    findings: [],
    decisions: [],
    events: [],
    remakes: [],
  };
  for (const d of draws) buildCase(rows, d, remakes.get(d.id) ?? null, opts);
  return { doctors: HISTORY_DOCTORS, ...rows };
}

/**
 * A time between 08:00 and 18:00 local time on the calendar day of `day`,
 * fixed by `key` so every run gives the same time. Taken from a hash, not the
 * random stream, so placing it moves no other draw.
 */
function officeHours(day: Date, key: string): Date {
  const minute = createHash('sha256').update(key).digest().readUInt32BE(0) % 600;
  return atLocalTime(day, 8 + Math.floor(minute / 60), minute % 60);
}

/** Lays one case's draws out in time and appends its rows. */
function buildCase(
  rows: Rows,
  d: CaseDraw,
  remake: RemakeDraw | null,
  opts: { anchor: Date; labId: string },
): void {
  // Built from time 0 (the scan), then shifted once the length is known.
  const steps: ChainStep[] = [];
  const runs: QcRun[] = [];
  const findings: QcFinding[] = [];
  const decisions: Decision[] = [];
  let t = 0;
  const current = (): CaseStatus | null => steps.at(-1)?.to ?? null;
  const step = (
    to: CaseStatus,
    actor: string,
    payload: Record<string, unknown>,
    at: number,
  ) => {
    steps.push({
      from: current(),
      to,
      actor,
      payload: { ...payload, synthetic: true },
      at: new Date(at),
    });
    t = at;
  };
  const caseRow = {
    guaranteeStatus: GuaranteeStatus.NOT_APPLICABLE as GuaranteeStatus,
    guaranteeExcludedFindingId: null as string | null,
    qcDoneAt: null as number | null,
    notifiedAt: null as number | null,
    decidedAt: null as number | null,
  };

  const createdAt = d.intakeMs;
  step(CaseStatus.RECEIVED, 'portal', {}, createdAt);

  const runQc = (attempt: 1 | 2, r: RunDraw, startAt: number) => {
    const runId = attempt === 1 ? d.ids.run1 : d.ids.run2;
    step(CaseStatus.QC_RUNNING, 'portal', {}, startAt);
    const doneAt = startAt + r.runMs;
    const decidedAt = doneAt + 400;
    const inputHash = sha(`${runId}:input`);
    runs.push({
      id: runId,
      caseId: d.id,
      attempt,
      prepFileId: d.ids.files[(attempt - 1) * 2],
      opposingFileId: d.ids.files[(attempt - 1) * 2 + 1],
      startedAt: new Date(startAt),
      clearanceDoneAt: new Date(doneAt),
      minClearanceMm: r.measuredMm,
      minPoint: r.point,
      inputHash,
      heatmapFileId: null,
      warnings: [],
      engineElapsedMs: r.engineMs,
    });
    let findingId: string | null = null;
    if (r.flagged) {
      findingId = attempt === 1 ? d.ids.finding1 : d.ids.finding2;
      findings.push({
        id: findingId,
        caseId: d.id,
        qcRunId: runId,
        type: QcFindingType.CLEARANCE,
        measuredMm: r.measuredMm,
        thresholdMm: d.thresholdMm,
        location: { point: r.point },
        detail: null,
        severity:
          r.measuredMm < 0.5 * d.thresholdMm ? Severity.HIGH : Severity.MEDIUM,
        createdAt: new Date(decidedAt),
      });
    } else {
      caseRow.guaranteeStatus = GuaranteeStatus.ELIGIBLE;
    }
    step(
      r.flagged ? CaseStatus.QC_FLAGGED : CaseStatus.QC_PASSED,
      'system',
      {
        qc_run_id: runId,
        attempt,
        input_hash: inputHash,
        min_clearance_mm: r.measuredMm,
        min_point: r.point,
        threshold_mm: d.thresholdMm,
        material: d.material,
        material_source: FieldSource.STRUCTURED,
        candidate_materials: [],
        rx_issues: [],
        engine_elapsed_ms: r.engineMs,
        warnings: [],
      },
      decidedAt,
    );
    caseRow.qcDoneAt = decidedAt;
    return { runId, findingId };
  };

  /** Sends a decision request on the flagged run and records the answer. */
  const ask = (
    n: 1 | 2,
    x: DecisionDraw,
    run: { runId: string; findingId: string | null },
    r: RunDraw,
  ) => {
    const id = n === 1 ? d.ids.decision1 : d.ids.decision2;
    const findingIds = [run.findingId!];
    const createdAtMs = t + 1500;
    const auto = x.review === null;
    if (!auto) {
      step(
        CaseStatus.PENDING_REVIEW,
        'system',
        { decision_id: id, reason: 'no_policy' },
        createdAtMs,
      );
    }
    const sentAt = auto ? createdAtMs : createdAtMs + x.review!.delayMs;
    const finalMessage = historyMessage(
      d.toothFdi,
      r.measuredMm,
      d.thresholdMm,
      d.material,
      run.findingId!,
    );
    const base = {
      caseId: d.id,
      qcRunId: run.runId,
      approvalMode: auto ? ApprovalMode.AUTO_POLICY : ApprovalMode.TECHNICIAN,
      policyId: auto ? REFERENCE_IDS.policy3 : null,
      templateId: auto ? 'clearance-below-threshold' : null,
      templateVersion: auto ? 1 : null,
      language: 'en',
      findingIds,
      finalMessage,
    };
    // Shifted to real times below; the hash needs the final sentAt.
    decisions.push({
      id,
      ...base,
      status: DecisionStatus.DECIDED,
      aiDraft: null,
      draftError: null,
      draftRequestedAt: auto ? null : new Date(createdAtMs),
      reviewedBy: auto ? null : x.review!.by,
      sentAt: new Date(sentAt),
      tokenHash: null,
      tokenExpiresAt: new Date(sentAt + MAGIC_LINK_TTL_HOURS * HOUR),
      tokenConsumedAt: new Date(sentAt + x.responseMs),
      choice: x.choice,
      decidedBy: x.decidedBy,
      decidedAt: new Date(sentAt + x.responseMs),
      hash: null,
      createdAt: new Date(createdAtMs),
    });
    step(
      CaseStatus.AWAITING_DECISION,
      auto ? 'system' : x.review!.by,
      auto
        ? {
            decision_id: id,
            decision_hash: null,
            approval_mode: 'auto_policy',
            policy_id: REFERENCE_IDS.policy3,
            policy_number: 3,
            template_id: 'clearance-below-threshold',
            template_version: 1,
          }
        : {
            decision_id: id,
            decision_hash: null,
            approval_mode: 'technician',
            reviewed_by: x.review!.by,
            // As sendDecision records when no draft is stored.
            edited_fields: ['subject', 'body', 'options'],
          },
      sentAt,
    );
    caseRow.notifiedAt = sentAt;
    const answeredAt = sentAt + x.responseMs;
    const target = {
      [DecisionChoice.RESCAN]: CaseStatus.ON_HOLD,
      [DecisionChoice.PROCEED]: CaseStatus.READY_FOR_DESIGN,
      [DecisionChoice.CALL_ME]: CaseStatus.FOLLOW_UP,
    }[x.choice];
    step(
      target,
      ACTOR[x.decidedBy],
      { decision_id: id, choice: x.choice, decided_by: x.decidedBy },
      answeredAt,
    );
    caseRow.decidedAt = answeredAt;
    if (x.choice === DecisionChoice.PROCEED) {
      caseRow.guaranteeStatus = GuaranteeStatus.EXCLUDED;
      caseRow.guaranteeExcludedFindingId = run.findingId;
    }
    return id;
  };

  if (d.noRecord) {
    // Checked by hand outside FirstFit: no run, no finding, no guarantee.
    // No endpoint writes these two events; only generated history has them.
    const by = d.shippedBy;
    const outside = {
      kind: QC_OUTSIDE_FIRSTFIT,
      note: 'Checked by hand; no FirstFit QC run',
    };
    step(CaseStatus.QC_RUNNING, by, outside, t + 2 * SECOND);
    step(CaseStatus.QC_PASSED, by, outside, t + 30 * MINUTE);
    caseRow.qcDoneAt = t;
  } else {
    const run1 = runQc(1, d.run1, t + 2 * SECOND);
    if (d.first) {
      const decisionId = ask(1, d.first, run1, d.run1);
      if (d.followUp) {
        const f = d.followUp;
        step(
          f.outcome === 'PROCEED'
            ? CaseStatus.READY_FOR_DESIGN
            : CaseStatus.ON_HOLD,
          f.by,
          {
            kind: 'follow_up_resolved',
            outcome: f.outcome,
            note: FOLLOW_UP_NOTE[f.outcome],
            recorded_by: f.by,
            decision_id: decisionId,
          },
          t + f.delayMs,
        );
        if (f.outcome === 'PROCEED') {
          caseRow.guaranteeStatus = GuaranteeStatus.EXCLUDED;
          caseRow.guaranteeExcludedFindingId = run1.findingId;
        }
      }
      if (d.run2) {
        const run2 = runQc(2, d.run2, t + d.rescanDelayMs);
        if (d.second) ask(2, d.second, run2, d.run2);
      }
    }
  }

  // Place the scan: inside the history window, shipped before anchor - 22 d.
  // The scan and the ship fall at office-hours times of day; moving each to
  // its time of day shifts it by under two days, so the window keeps three
  // days in hand.
  const anchor = opts.anchor.getTime();
  const lastQc = caseRow.qcDoneAt!;
  const drawnShipAt = Math.round(Math.max(lastQc + d.shipDays * DAY, t + HOUR));
  const earliest = anchor - 182 * DAY;
  const latest = Math.min(
    anchor - 25 * DAY,
    anchor - 22 * DAY - drawnShipAt - 3 * DAY,
  );
  const scan = officeHours(
    new Date(Math.round(earliest + d.scanAt * (latest - earliest))),
    `${d.id}:scan`,
  ).getTime();
  // Ship 4-10 days after the last QC, after whatever came last, at an
  // office-hours time no earlier than the drawn one: a day later when the
  // time on the drawn day falls before it.
  let ship = officeHours(new Date(scan + drawnShipAt), `${d.id}:ship`);
  while (ship.getTime() - scan < drawnShipAt) ship = nextLocalDay(ship);
  const shipAt = ship.getTime() - scan;
  const shipped = {
    kind: 'shipped',
    shipped_by: d.shippedBy,
    guarantee_status: caseRow.guaranteeStatus,
  };
  if (current() === CaseStatus.QC_PASSED) {
    step(
      CaseStatus.READY_FOR_DESIGN,
      d.shippedBy,
      { kind: 'released_to_design', released_by: d.shippedBy },
      shipAt,
    );
  }
  step(CaseStatus.SHIPPED, d.shippedBy, shipped, shipAt);

  const at = (ms: number) => new Date(scan + ms);
  const shift = (x: Date) => at(x.getTime());

  let remakeRow: Remake | null = null;
  if (remake) {
    remakeRow = buildRemake(d, remake, {
      scan,
      shipAt,
      anchor,
      runs,
      decisions,
      steps,
      shippedGuaranteeStatus: caseRow.guaranteeStatus,
    });
    step(
      CaseStatus.REMAKE_REVIEW,
      remakeRow.loggedBy,
      {
        kind: 'remake_logged',
        remake_id: remakeRow.id,
        reason: remakeRow.reason,
        reason_group: REASON_GROUP[remakeRow.reason],
        requested_on: localDateOfStored(remakeRow.requestedOn),
        note: remakeRow.note,
        logged_by: remakeRow.loggedBy,
        suggestion: remakeRow.suggestion,
        suggested_charge_rate_pct: remakeRow.suggestedChargeRatePct,
      },
      remakeRow.loggedAt.getTime() - scan,
    );
    step(
      CaseStatus.REMAKE_IN_PROGRESS,
      remakeRow.decidedBy!,
      {
        kind: 'remake_decided',
        remake_id: remakeRow.id,
        outcome: remakeRow.outcome,
        charge_rate_pct: remakeRow.chargeRatePct,
        suggestion: remakeRow.suggestion,
        suggested_charge_rate_pct: remakeRow.suggestedChargeRatePct,
        override: remakeRow.override,
        note: remakeRow.decisionNote,
        decided_by: remakeRow.decidedBy,
      },
      remakeRow.decidedAt!.getTime() - scan,
    );
  }

  // Shift to real times; hash each sent decision and record it in its send event.
  for (const r of runs) {
    r.startedAt = shift(r.startedAt);
    r.clearanceDoneAt = shift(r.clearanceDoneAt!);
  }
  for (const f of findings) f.createdAt = shift(f.createdAt);
  for (const x of decisions) {
    x.createdAt = shift(x.createdAt);
    x.draftRequestedAt = x.draftRequestedAt && shift(x.draftRequestedAt);
    x.sentAt = shift(x.sentAt!);
    x.tokenExpiresAt = shift(x.tokenExpiresAt!);
    x.tokenConsumedAt = shift(x.tokenConsumedAt!);
    x.decidedAt = shift(x.decidedAt!);
    x.hash = computeDecisionHash({
      caseId: x.caseId,
      qcRunId: x.qcRunId,
      approvalMode: x.approvalMode,
      policyId: x.policyId,
      templateId: x.templateId,
      templateVersion: x.templateVersion,
      language: x.language,
      findingIds: x.findingIds,
      finalMessage: x.finalMessage,
      sentAt: x.sentAt.toISOString(),
    });
  }
  const hashOf = new Map(decisions.map((x) => [x.id, x.hash]));
  const shiftedSteps = steps.map((s) => {
    const p = s.payload;
    const sends = s.to === CaseStatus.AWAITING_DECISION && 'decision_hash' in p;
    return {
      ...s,
      at: shift(s.at),
      payload: sends
        ? { ...p, decision_hash: hashOf.get(p.decision_id as string) }
        : p,
    };
  });
  const events = buildEventChain(d.id, shiftedSteps);
  const last = events.at(-1)!;

  rows.cases.push({
    id: d.id,
    status: last.toStatus,
    labId: opts.labId,
    doctorId: d.doctor.id,
    toothFdi: d.toothFdi,
    roi: { center: d.roiCenter, radius_mm: 5.0 },
    thresholdMm: d.noRecord ? null : d.thresholdMm,
    rxStructured: {
      fdi: d.toothFdi,
      restoration_type: 'crown',
      material: RX_MATERIAL[d.material] ?? null,
      shade: d.shade,
    },
    rxNotes: `#${d.toothFdi} ${RX_MATERIAL[d.material]} crown, ${d.shade}`,
    material: d.material,
    materialSource: FieldSource.STRUCTURED,
    guaranteeStatus: caseRow.guaranteeStatus,
    guaranteeExcludedFindingId: caseRow.guaranteeExcludedFindingId,
    qcError: null,
    scanSubmittedAt: new Date(scan),
    ingestedAt: at(createdAt),
    qcDoneAt: at(caseRow.qcDoneAt!),
    notifiedAt: caseRow.notifiedAt === null ? null : at(caseRow.notifiedAt),
    decidedAt: caseRow.decidedAt === null ? null : at(caseRow.decidedAt),
    shippedAt: at(shipAt),
    synthetic: true,
    createdAt: at(createdAt),
    updatedAt: last.createdAt,
  });
  rows.runs.push(...runs);
  rows.findings.push(...findings);
  rows.decisions.push(...decisions);
  rows.events.push(...events);
  if (remakeRow) rows.remakes.push(remakeRow);
}

/** A `@db.Date` value (UTC midnight) back to its YYYY-MM-DD. */
function localDateOfStored(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * The remake row, logged 7-40 days after shipping (and days before the
 * anchor) and decided within three days, with the suggestion worked out
 * from the record the way logging one does.
 */
function buildRemake(
  d: CaseDraw,
  x: RemakeDraw,
  ctx: {
    scan: number;
    shipAt: number;
    anchor: number;
    runs: QcRun[];
    decisions: Decision[];
    steps: ChainStep[];
    shippedGuaranteeStatus: GuaranteeStatus;
  },
): Remake {
  const shippedAt = ctx.scan + ctx.shipAt;
  const maxDays = Math.min(40, (ctx.anchor - shippedAt) / DAY - 4);
  const loggedAt = Math.round(
    shippedAt + (7 + x.logDays * (maxDays - 7)) * DAY,
  );
  const decidedAt = loggedAt + x.decideMs;
  const shipDay = localDate(new Date(shippedAt));
  const asked = localDate(new Date(loggedAt - x.requestedDaysBack * DAY));
  const requestedOn = asked < shipDay ? shipDay : asked;

  // As logging a remake reads it: the latest run with a result, the decided
  // decision on that run, and the lab's Proceed after a call if there was one.
  const run = [...ctx.runs].sort((a, b) => b.attempt - a.attempt)[0] ?? null;
  const decision = run
    ? (ctx.decisions
        .filter(
          (y) => y.qcRunId === run.id && y.status === DecisionStatus.DECIDED,
        )
        .at(-1) ?? null)
    : null;
  const followUpStep = ctx.steps.findLast(
    (s) => s.payload.kind === 'follow_up_resolved',
  );
  const followUp =
    followUpStep && followUpStep.payload.outcome === 'PROCEED'
      ? {
          recordedBy: followUpStep.actor,
          recordedAt: new Date(
            ctx.scan + followUpStep.at.getTime(),
          ).toISOString(),
          note: followUpStep.payload.note as string,
        }
      : null;
  const suggestion = suggestGuarantee({
    reason: x.reason,
    shippedGuaranteeStatus: ctx.shippedGuaranteeStatus,
    hasQcRecord: run !== null,
    proceedRecordedByLab: followUp !== null,
    // Generated chains always verify.
    logVerified: true,
    policyChargeRatePct: POLICY_CHARGE_RATE_PCT,
  });
  const basis: SuggestionBasis = {
    reasonGroup: REASON_GROUP[x.reason],
    shippedGuaranteeStatus: ctx.shippedGuaranteeStatus,
    hasQcRecord: run !== null,
    dentistChoice: decision?.choice ?? null,
    decidedBy: decision?.decidedBy ?? null,
    decidedAt: decision
      ? new Date(ctx.scan + decision.decidedAt!.getTime()).toISOString()
      : null,
    minClearanceMm: run?.minClearanceMm ?? null,
    followUp,
    logBrokenAtSeq: null,
  };

  const suggested = suggestedOutcome(suggestion.kind);
  const outcomes = Object.values(RemakeOutcome);
  let outcome: RemakeOutcome;
  let note: string | null = null;
  if (suggested === null) {
    outcome = outcomes[Math.floor(x.outcomePick * outcomes.length)];
    note = JUDGED_NOTE[outcome];
  } else if (x.outcomeRoll < 0.85) {
    outcome = suggested;
  } else if (x.outcomeRoll < 0.95) {
    outcome = RemakeOutcome.WAIVED_GOODWILL;
    note = GOODWILL_NOTE;
  } else {
    const others = outcomes.filter(
      (o) => o !== suggested && o !== RemakeOutcome.WAIVED_GOODWILL,
    );
    outcome = others[Math.floor(x.outcomePick * others.length)];
    note = OTHER_OUTCOME_NOTE;
  }
  const chargeRatePct =
    outcome === RemakeOutcome.CHARGED_PER_POLICY
      ? POLICY_CHARGE_RATE_PCT
      : null;
  const against = { suggestion, outcome, chargeRatePct };
  const override = isOverride(against);
  if (noteRequired(against) && note === null) note = OTHER_OUTCOME_NOTE;

  return {
    id: x.id,
    caseId: d.id,
    reason: x.reason,
    requestedOn: toStoredDate(requestedOn),
    note: x.note,
    loggedBy: x.loggedBy,
    loggedAt: new Date(loggedAt),
    suggestion: suggestion.kind,
    suggestedChargeRatePct: suggestion.chargeRatePct,
    suggestionBasis: basis as unknown as Remake['suggestionBasis'],
    shippedGuaranteeStatus: ctx.shippedGuaranteeStatus,
    qcRunId: run?.id ?? null,
    dentistDecisionId: decision?.id ?? null,
    outcome,
    chargeRatePct,
    override,
    decisionNote: note,
    decidedBy: x.decidedBy,
    decidedAt: new Date(decidedAt),
  };
}
