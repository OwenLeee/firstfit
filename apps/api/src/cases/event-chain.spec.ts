import { CaseStatus } from '../generated/prisma/enums.js';
import { verifyChain } from './case-hash.js';
import { buildEventChain, type ChainStep } from './event-chain.js';

const CASE_ID = '00000000-0000-4000-8000-0000000000c1';
const T0 = new Date('2026-11-02T09:00:00.000Z');
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

function steps(): ChainStep[] {
  return [
    {
      from: null,
      to: CaseStatus.RECEIVED,
      actor: 'portal',
      payload: {},
      at: at(0),
    },
    {
      from: CaseStatus.RECEIVED,
      to: CaseStatus.QC_RUNNING,
      actor: 'portal',
      payload: {},
      at: at(1),
    },
    {
      from: CaseStatus.QC_RUNNING,
      to: CaseStatus.QC_PASSED,
      actor: 'system',
      payload: { min_clearance_mm: 1.2 },
      at: at(2),
    },
    {
      from: CaseStatus.QC_PASSED,
      to: CaseStatus.READY_FOR_DESIGN,
      actor: 'J. Park',
      payload: { kind: 'released_to_design', released_by: 'J. Park' },
      at: at(60 * 24 * 5),
    },
    {
      from: CaseStatus.READY_FOR_DESIGN,
      to: CaseStatus.SHIPPED,
      actor: 'J. Park',
      payload: {
        kind: 'shipped',
        shipped_by: 'J. Park',
        guarantee_status: 'ELIGIBLE',
      },
      at: at(60 * 24 * 5),
    },
  ];
}

describe('buildEventChain', () => {
  it('built chain verifies', () => {
    const events = buildEventChain(CASE_ID, steps());
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(events.every((e) => e.caseId === CASE_ID)).toBe(true);
    expect(events[4].createdAt).toEqual(at(60 * 24 * 5));
    expect(new Set(events.map((e) => e.id)).size).toBe(5);
    expect(verifyChain(events)).toEqual({ valid: true, brokenAtSeq: null });
  });

  it('editing a payload breaks verification at that seq', () => {
    const events = buildEventChain(CASE_ID, steps());
    events[2] = { ...events[2], payload: { min_clearance_mm: 1.3 } };
    expect(verifyChain(events)).toEqual({ valid: false, brokenAtSeq: 3 });
  });

  it('an illegal step throws', () => {
    const s = steps();
    s[2] = { ...s[2], to: CaseStatus.SHIPPED };
    expect(() => buildEventChain(CASE_ID, s)).toThrow(/QC_RUNNING -> SHIPPED/);
    const first = steps();
    first[0] = { ...first[0], to: CaseStatus.QC_RUNNING };
    expect(() => buildEventChain(CASE_ID, first)).toThrow(/RECEIVED/);
    const gap = steps();
    gap[3] = { ...gap[3], from: CaseStatus.QC_FLAGGED };
    expect(() => buildEventChain(CASE_ID, gap)).toThrow(/follow/);
  });

  it('time going backwards throws', () => {
    const s = steps();
    s[3] = { ...s[3], at: at(1) };
    expect(() => buildEventChain(CASE_ID, s)).toThrow(/backwards/);
  });
});
