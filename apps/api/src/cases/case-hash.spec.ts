import {
  canonicalJson,
  computeEventHash,
  GENESIS_HASH,
  verifyChain,
  type EventHashInput,
  type StoredEvent,
} from './case-hash.js';

const CASE_ID = '00000000-0000-4000-8000-000000000001';

function buildChain(): StoredEvent[] {
  const steps: Array<
    Pick<EventHashInput, 'fromStatus' | 'toStatus' | 'payload'>
  > = [
    { fromStatus: null, toStatus: 'RECEIVED', payload: {} },
    { fromStatus: 'RECEIVED', toStatus: 'QC_RUNNING', payload: { job: 'a' } },
    {
      fromStatus: 'QC_RUNNING',
      toStatus: 'QC_PASSED',
      payload: { min_clearance_mm: 1.2 },
    },
  ];
  const events: StoredEvent[] = [];
  let prevHash = GENESIS_HASH;
  steps.forEach((step, i) => {
    const createdAt = new Date(Date.UTC(2026, 11, 13, 0, 0, i));
    const input: EventHashInput = {
      caseId: CASE_ID,
      seq: i + 1,
      actor: 'test',
      ...step,
      createdAt: createdAt.toISOString(),
      prevHash,
    };
    const hash = computeEventHash(input);
    events.push({ ...input, createdAt, hash });
    prevHash = hash;
  });
  return events;
}

describe('canonicalJson', () => {
  it('sorts keys recursively with no whitespace', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(
      '{"a":{"c":3,"d":2},"b":1}',
    );
  });
});

describe('computeEventHash', () => {
  it('is deterministic 64-hex sha256', () => {
    const input: EventHashInput = {
      caseId: CASE_ID,
      seq: 1,
      fromStatus: null,
      toStatus: 'RECEIVED',
      actor: 'test',
      payload: { z: 1, a: [1, { y: 2, x: 1 }] },
      createdAt: '2026-12-13T00:00:00.000Z',
      prevHash: GENESIS_HASH,
    };
    const a = computeEventHash(input);
    const b = computeEventHash({ ...input });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('verifyChain', () => {
  it('passes on a valid 3-event chain', () => {
    expect(verifyChain(buildChain())).toEqual({
      valid: true,
      brokenAtSeq: null,
    });
  });

  it('detects a tampered payload at seq 2', () => {
    const events = buildChain();
    events[1] = { ...events[1], payload: { job: 'tampered' } };
    expect(verifyChain(events)).toEqual({ valid: false, brokenAtSeq: 2 });
  });
});
