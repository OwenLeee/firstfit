import type {
  Decision,
  QcFinding,
  QcRun,
  Remake,
} from '../generated/prisma/client.js';
import { buildRemakeView } from './evidence.js';

const T = new Date('2026-12-18T15:00:00.000Z');

const remake = {
  id: 'remake-1',
  caseId: 'case-1',
  reason: 'TOO_THIN_OR_PERFORATED',
  requestedOn: new Date('2026-12-18T00:00:00.000Z'),
  note: '',
  loggedBy: 'J. Park',
  loggedAt: T,
  suggestion: 'CHARGE_PER_POLICY',
  suggestedChargeRatePct: 50,
  suggestionBasis: {
    reasonGroup: 'clearance',
    shippedGuaranteeStatus: 'EXCLUDED',
    hasQcRecord: true,
    dentistChoice: 'PROCEED',
    decidedBy: 'DENTIST',
    decidedAt: T.toISOString(),
    minClearanceMm: 0.6,
    followUp: null,
  },
  shippedGuaranteeStatus: 'EXCLUDED',
  qcRunId: 'run-1',
  dentistDecisionId: 'dec-1',
  outcome: null,
  chargeRatePct: null,
  override: null,
  decisionNote: null,
  decidedBy: null,
  decidedAt: null,
} as Remake;

const finding = (over: Partial<QcFinding> = {}) =>
  ({
    id: 'f-1',
    caseId: 'case-1',
    qcRunId: 'run-1',
    type: 'CLEARANCE',
    measuredMm: 0.6,
    thresholdMm: 1.5,
    location: { point: [1, 2, 3] },
    detail: null,
    severity: 'HIGH',
    createdAt: T,
    ...over,
  }) as QcFinding;

const run = (findings: QcFinding[]) =>
  ({
    id: 'run-1',
    attempt: 1,
    minClearanceMm: 0.6,
    findings,
  }) as QcRun & { findings: QcFinding[] };

const decision = {
  id: 'dec-1',
  choice: 'PROCEED',
  decidedBy: 'DENTIST',
  decidedAt: T,
  sentAt: T,
  finalMessage: { subject: 'Tooth 36', body: 'The scan shows 0.60 mm.' },
  hash: 'h'.repeat(64),
} as unknown as Decision;

const valid = { valid: true, brokenAtSeq: null };

describe('buildRemakeView', () => {
  it('a failed log check is reported with its seq', () => {
    const view = buildRemakeView({
      remake,
      run: run([finding()]),
      thresholdMm: 1,
      dentistDecision: decision,
      chain: { valid: false, brokenAtSeq: 4 },
      policyChargeRatePct: 50,
    });
    expect(view.evidence.chain).toEqual({ valid: false, brokenAtSeq: 4 });
  });

  it('missing decision gives dentistDecision null', () => {
    const view = buildRemakeView({
      remake,
      run: run([finding()]),
      thresholdMm: 1,
      dentistDecision: null,
      chain: valid,
      policyChargeRatePct: 50,
    });
    expect(view.evidence.dentistDecision).toBeNull();
    expect(view.evidence.qcRun).toMatchObject({
      id: 'run-1',
      minClearanceMm: 0.6,
    });
  });

  it('thresholdMm comes from the clearance finding, else the case', () => {
    const withFinding = buildRemakeView({
      remake,
      run: run([finding()]),
      thresholdMm: 1,
      dentistDecision: decision,
      chain: valid,
      policyChargeRatePct: 50,
    });
    expect(withFinding.evidence.qcRun?.thresholdMm).toBe(1.5);
    const without = buildRemakeView({
      remake,
      run: run([]),
      thresholdMm: 1,
      dentistDecision: decision,
      chain: valid,
      policyChargeRatePct: 50,
    });
    expect(without.evidence.qcRun?.thresholdMm).toBe(1);
  });

  it('shows the stored date, the label and the sent message', () => {
    const view = buildRemakeView({
      remake,
      run: run([finding()]),
      thresholdMm: 1,
      dentistDecision: decision,
      chain: valid,
      policyChargeRatePct: 40,
    });
    expect(view).toMatchObject({
      requestedOn: '2026-12-18',
      reasonLabel: 'Too thin or perforated after adjustment',
      reasonGroup: 'clearance',
      policyChargeRatePct: 40,
      decision: null,
      suggestion: { kind: 'CHARGE_PER_POLICY', chargeRatePct: 50 },
    });
    expect(view.evidence.dentistDecision).toEqual({
      choice: 'PROCEED',
      decidedBy: 'DENTIST',
      decidedAt: T.toISOString(),
      sentAt: T.toISOString(),
      subject: 'Tooth 36',
      body: 'The scan shows 0.60 mm.',
      hash: 'h'.repeat(64),
    });
  });
});
