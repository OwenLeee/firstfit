import {
  computeEventHash,
  GENESIS_HASH,
  type EventHashInput,
  type StoredEvent,
} from './case-hash.js';
import { verifyCaseLog, type SentDecision } from './case-log.js';
import { computeDecisionHash } from '../decisions/decision-hash.js';

const CASE_ID = '00000000-0000-4000-8000-000000000001';
const DECISION_ID = '00000000-0000-4000-8000-000000000002';
const MESSAGE = {
  subject: 'Tooth 36',
  body: 'The scan shows 0.60 mm.',
  cited_findings: ['f1'],
  options: [{ key: 'rescan', label: 'Rescan now', consequence: 'Same.' }],
};
const SENT_AT = new Date(Date.UTC(2026, 11, 13, 0, 1, 0, 123));

function decision(): SentDecision {
  const d = {
    id: DECISION_ID,
    caseId: CASE_ID,
    qcRunId: '00000000-0000-4000-8000-000000000003',
    approvalMode: 'TECHNICIAN',
    policyId: null,
    templateId: null,
    templateVersion: null,
    language: 'en',
    findingIds: ['f2', 'f1'],
    finalMessage: MESSAGE,
    sentAt: SENT_AT,
  };
  return {
    ...d,
    hash: computeDecisionHash({ ...d, sentAt: SENT_AT.toISOString() }),
  };
}

/** RECEIVED -> QC_RUNNING -> QC_FLAGGED -> AWAITING_DECISION (sends `d`). */
function buildLog(d: SentDecision): StoredEvent[] {
  const steps: Array<
    Pick<EventHashInput, 'fromStatus' | 'toStatus' | 'payload'>
  > = [
    { fromStatus: null, toStatus: 'RECEIVED', payload: {} },
    { fromStatus: 'RECEIVED', toStatus: 'QC_RUNNING', payload: {} },
    { fromStatus: 'QC_RUNNING', toStatus: 'QC_FLAGGED', payload: {} },
    {
      fromStatus: 'QC_FLAGGED',
      toStatus: 'AWAITING_DECISION',
      payload: { decision_id: d.id, decision_hash: d.hash },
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

describe('verifyCaseLog', () => {
  it('passes when the chain, the status and the sent message agree', () => {
    const d = decision();
    expect(verifyCaseLog(buildLog(d), 'AWAITING_DECISION', [d])).toEqual({
      valid: true,
      brokenAtSeq: null,
    });
  });

  it('reports a broken chain as before', () => {
    const d = decision();
    const events = buildLog(d);
    events[1] = { ...events[1], actor: 'mallory' };
    expect(verifyCaseLog(events, 'AWAITING_DECISION', [d])).toEqual({
      valid: false,
      brokenAtSeq: 2,
    });
  });

  it('fails at the last event when the status disagrees with the log', () => {
    const d = decision();
    expect(verifyCaseLog(buildLog(d), 'QC_PASSED', [d])).toEqual({
      valid: false,
      brokenAtSeq: 4,
    });
  });

  it('fails when the newest events are removed', () => {
    const d = decision();
    const events = buildLog(d).slice(0, 3);
    expect(verifyCaseLog(events, 'AWAITING_DECISION', [])).toEqual({
      valid: false,
      brokenAtSeq: 3,
    });
  });

  it('fails at the send event when the sent message was edited', () => {
    const d = decision();
    const events = buildLog(d);
    const edited = {
      ...d,
      finalMessage: { ...MESSAGE, body: 'The scan shows 1.60 mm.' },
    };
    expect(verifyCaseLog(events, 'AWAITING_DECISION', [edited])).toEqual({
      valid: false,
      brokenAtSeq: 4,
    });
  });

  it('fails when the sent message and its stored hash were both rewritten', () => {
    const d = decision();
    const events = buildLog(d);
    const finalMessage = { ...MESSAGE, body: 'Edited.' };
    const rewritten = {
      ...d,
      finalMessage,
      hash: computeDecisionHash({
        ...d,
        finalMessage,
        sentAt: SENT_AT.toISOString(),
      }),
    };
    expect(verifyCaseLog(events, 'AWAITING_DECISION', [rewritten])).toEqual({
      valid: false,
      brokenAtSeq: 4,
    });
  });

  it('fails when a sent decision has no hash', () => {
    const d = decision();
    expect(
      verifyCaseLog(buildLog(d), 'AWAITING_DECISION', [{ ...d, hash: null }]),
    ).toEqual({ valid: false, brokenAtSeq: 4 });
  });

  it('matches the hash whatever the key order of the stored message', () => {
    const d = decision();
    const reordered = {
      ...d,
      finalMessage: JSON.parse(
        '{"options":[{"consequence":"Same.","label":"Rescan now","key":"rescan"}],' +
          '"cited_findings":["f1"],"body":"The scan shows 0.60 mm.","subject":"Tooth 36"}',
      ) as unknown,
    };
    expect(
      verifyCaseLog(buildLog(d), 'AWAITING_DECISION', [reordered]),
    ).toEqual({ valid: true, brokenAtSeq: null });
  });
});
