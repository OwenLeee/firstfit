import { CaseStatus } from '../generated/prisma/enums.js';
import { buildTimeline } from './timeline.js';

const T0 = Date.parse('2026-12-17T10:00:00.000Z');
const at = (s: number) => new Date(T0 + s * 1000);

const event = (
  seq: number,
  fromStatus: CaseStatus | null,
  toStatus: CaseStatus,
  actor = 'system',
  payload: Record<string, unknown> = {},
) => ({ seq, fromStatus, toStatus, actor, payload, createdAt: at(seq * 10) });

const base = { scanSubmittedAt: at(0), ingestedAt: at(1) };
const S = CaseStatus;

describe('buildTimeline', () => {
  it('names a check done by hand outside FirstFit in plain words', () => {
    const outside = {
      kind: 'qc_outside_firstfit',
      note: 'Checked by hand; no FirstFit QC run',
    };
    const steps = buildTimeline({ ...base, status: S.SHIPPED }, [
      event(1, null, S.RECEIVED, 'portal'),
      event(2, S.RECEIVED, S.QC_RUNNING, 'J. Park', outside),
      event(3, S.QC_RUNNING, S.QC_PASSED, 'J. Park', outside),
      event(4, S.QC_PASSED, S.READY_FOR_DESIGN, 'J. Park', {
        kind: 'released_to_design',
      }),
      event(5, S.READY_FOR_DESIGN, S.SHIPPED, 'J. Park', { kind: 'shipped' }),
    ]);
    expect(steps.map((s) => s.label)).toEqual([
      'Scan submitted',
      'Ingested',
      'Checked by hand outside FirstFit',
      'Shipped',
    ]);
  });

  it('shows a technician confirm that leaves RX_REVIEW', () => {
    const steps = buildTimeline({ ...base, status: S.QC_FLAGGED }, [
      event(1, null, S.RECEIVED),
      event(2, S.RECEIVED, S.QC_RUNNING),
      event(3, S.QC_RUNNING, S.RX_REVIEW, 'system', { attempt: 1 }),
      event(4, S.RX_REVIEW, S.QC_FLAGGED, 'Lab technician', {
        material: 'ZIRCONIA',
        confirmed_by: 'Lab technician',
      }),
    ]);
    expect(steps.map((s) => s.label)).toEqual([
      'Scan submitted',
      'Ingested',
      'QC done',
      'Rx confirmed by Lab technician',
      'Dentist notified',
    ]);
    expect(steps.at(-1)?.at).toBeNull();
  });

  it('shows each of several confirms of one Rx, in order', () => {
    const steps = buildTimeline({ ...base, status: S.QC_PASSED }, [
      event(1, null, S.RECEIVED),
      event(2, S.RECEIVED, S.QC_RUNNING),
      event(3, S.QC_RUNNING, S.RX_REVIEW),
      event(4, S.RX_REVIEW, S.QC_PASSED, 'J. Park', {
        fields: { material: 'ZIRCONIA' },
        material: 'ZIRCONIA',
        confirmed_by: 'J. Park',
      }),
      event(5, S.QC_PASSED, S.QC_PASSED, 'Dana', {
        kind: 'rx_confirmed',
        fields: { shade: 'A2' },
        guarantee: 'ELIGIBLE',
      }),
    ]);
    expect(steps.map((s) => s.label)).toEqual([
      'Scan submitted',
      'Ingested',
      'QC done',
      'Rx confirmed by J. Park',
      'Rx confirmed by Dana',
    ]);
  });

  it('waits for QC while the case is running and for nothing once decided', () => {
    const running = buildTimeline({ ...base, status: S.QC_RUNNING }, [
      event(1, null, S.RECEIVED),
      event(2, S.RECEIVED, S.QC_RUNNING),
    ]);
    expect(running.at(-1)).toMatchObject({ label: 'QC done', at: null });
    const shipped = buildTimeline({ ...base, status: S.SHIPPED }, []);
    expect(shipped.every((s) => s.at !== null)).toBe(true);
  });

  /** Run 1 flagged, sent and put on hold; the rescan goes to RX_REVIEW. */
  const rescanToRxReview = () => [
    event(1, null, S.RECEIVED, 'portal'),
    event(2, S.RECEIVED, S.QC_RUNNING),
    event(3, S.QC_RUNNING, S.QC_FLAGGED),
    event(4, S.QC_FLAGGED, S.PENDING_REVIEW),
    event(5, S.PENDING_REVIEW, S.AWAITING_DECISION, 'Lab technician'),
    event(6, S.AWAITING_DECISION, S.ON_HOLD, 'Dr. M. Novak'),
    event(7, S.ON_HOLD, S.QC_RUNNING, 'portal'),
    event(8, S.QC_RUNNING, S.RX_REVIEW),
  ];
  const confirmTo = (seq: number, to: CaseStatus) =>
    event(seq, S.RX_REVIEW, to, 'Lab technician', {
      material: 'ZIRCONIA',
      confirmed_by: 'Lab technician',
    });
  const labelled = (steps: ReturnType<typeof buildTimeline>) =>
    steps.map((s) => `${s.label}${s.at ? '' : ' (waiting)'}`);

  it('waits on nothing from the dentist while a rescan is in RX_REVIEW', () => {
    const steps = buildTimeline(
      { ...base, status: S.RX_REVIEW },
      rescanToRxReview(),
    );
    expect(labelled(steps)).toEqual([
      'Scan submitted',
      'Ingested',
      'QC done',
      'Dentist notified',
      'Decided',
      'Rescan received',
      'QC done (rescan)',
    ]);
  });

  it('a rescan confirmed to QC_PASSED notifies the dentist once, for run 1', () => {
    const steps = buildTimeline({ ...base, status: S.QC_PASSED }, [
      ...rescanToRxReview(),
      confirmTo(9, S.QC_PASSED),
    ]);
    expect(labelled(steps)).toEqual([
      'Scan submitted',
      'Ingested',
      'QC done',
      'Dentist notified',
      'Decided',
      'Rescan received',
      'QC done (rescan)',
      'Rx confirmed by Lab technician',
    ]);
  });

  it('a rescan confirmed to a new draft has one dentist step per decision', () => {
    const steps = buildTimeline({ ...base, status: S.PENDING_REVIEW }, [
      ...rescanToRxReview(),
      confirmTo(9, S.QC_FLAGGED),
      event(10, S.QC_FLAGGED, S.PENDING_REVIEW),
    ]);
    expect(labelled(steps)).toEqual([
      'Scan submitted',
      'Ingested',
      'QC done',
      'Dentist notified',
      'Decided',
      'Rescan received',
      'QC done (rescan)',
      'Rx confirmed by Lab technician',
      'Dentist notified (rescan) (waiting)',
    ]);
    expect(
      steps
        .filter((s) => s.label.startsWith('Dentist notified'))
        .map((s) => s.runNumber),
    ).toEqual([1, 2]);
  });

  it('names the dentist steps of each rescan after it', () => {
    const steps = buildTimeline({ ...base, status: S.AWAITING_DECISION }, [
      ...rescanToRxReview(),
      confirmTo(9, S.QC_FLAGGED),
      event(10, S.QC_FLAGGED, S.AWAITING_DECISION),
      event(11, S.AWAITING_DECISION, S.ON_HOLD, 'Dr. M. Novak'),
      event(12, S.ON_HOLD, S.QC_RUNNING, 'portal'),
      event(13, S.QC_RUNNING, S.QC_FLAGGED),
      event(14, S.QC_FLAGGED, S.AWAITING_DECISION),
    ]);
    expect(labelled(steps).slice(4)).toEqual([
      'Decided',
      'Rescan received',
      'QC done (rescan)',
      'Rx confirmed by Lab technician',
      'Dentist notified (rescan)',
      'Decided (rescan)',
      'Rescan 2 received',
      'QC done (rescan 2)',
      'Dentist notified (rescan 2)',
      'Decided (rescan 2) (waiting)',
    ]);
  });

  it('a repeated notification in one run is shown once', () => {
    const steps = buildTimeline({ ...base, status: S.AWAITING_DECISION }, [
      event(1, null, S.RECEIVED),
      event(2, S.RECEIVED, S.QC_RUNNING),
      event(3, S.QC_RUNNING, S.QC_FLAGGED),
      event(4, S.QC_FLAGGED, S.AWAITING_DECISION),
      event(5, S.AWAITING_DECISION, S.AWAITING_DECISION, 'system', {
        resent: true,
      }),
    ]);
    expect(labelled(steps)).toEqual([
      'Scan submitted',
      'Ingested',
      'QC done',
      'Dentist notified',
      'Decided (waiting)',
    ]);
  });

  it('a follow-up outcome is a step after the decision, before a rescan or shipping', () => {
    const called = [
      event(1, null, S.RECEIVED),
      event(2, S.RECEIVED, S.QC_RUNNING),
      event(3, S.QC_RUNNING, S.QC_FLAGGED),
      event(4, S.QC_FLAGGED, S.AWAITING_DECISION),
      event(5, S.AWAITING_DECISION, S.FOLLOW_UP, 'dentist'),
    ];
    const rescan = buildTimeline({ ...base, status: S.QC_RUNNING }, [
      ...called,
      event(6, S.FOLLOW_UP, S.ON_HOLD, 'J. Park', {
        kind: 'follow_up_resolved',
        outcome: 'RESCAN',
      }),
      event(7, S.ON_HOLD, S.QC_RUNNING, 'portal'),
    ]);
    expect(labelled(rescan)).toEqual([
      'Scan submitted',
      'Ingested',
      'QC done',
      'Dentist notified',
      'Decided',
      'Follow-up recorded by J. Park',
      'Rescan received',
      'QC done (rescan) (waiting)',
    ]);
    const proceed = buildTimeline({ ...base, status: S.READY_FOR_DESIGN }, [
      ...called,
      event(6, S.FOLLOW_UP, S.READY_FOR_DESIGN, 'Dana', {
        kind: 'follow_up_resolved',
        outcome: 'PROCEED',
      }),
    ]);
    expect(labelled(proceed).slice(4)).toEqual([
      'Decided',
      'Follow-up recorded by Dana',
    ]);
  });

  it('shipped and remake steps follow the decision step in time order', () => {
    const steps = buildTimeline({ ...base, status: S.REMAKE_IN_PROGRESS }, [
      event(1, null, S.RECEIVED),
      event(2, S.RECEIVED, S.QC_RUNNING),
      event(3, S.QC_RUNNING, S.QC_FLAGGED),
      event(4, S.QC_FLAGGED, S.AWAITING_DECISION),
      event(5, S.AWAITING_DECISION, S.READY_FOR_DESIGN, 'dentist'),
      event(6, S.READY_FOR_DESIGN, S.SHIPPED, 'Dana', { kind: 'shipped' }),
      event(7, S.SHIPPED, S.REMAKE_REVIEW, 'J. Park', {
        kind: 'remake_logged',
      }),
      event(8, S.REMAKE_REVIEW, S.REMAKE_IN_PROGRESS, 'J. Park', {
        kind: 'remake_decided',
      }),
    ]);
    expect(labelled(steps).slice(4)).toEqual([
      'Decided',
      'Shipped',
      'Remake logged',
      'Remake decided',
    ]);
    const at = steps.slice(-3).map((s) => s.at!);
    expect([...at].sort()).toEqual(at);
  });

  it('a follow-up proceed comes before shipping', () => {
    const steps = buildTimeline({ ...base, status: S.SHIPPED }, [
      event(1, null, S.RECEIVED),
      event(2, S.RECEIVED, S.QC_RUNNING),
      event(3, S.QC_RUNNING, S.QC_FLAGGED),
      event(4, S.QC_FLAGGED, S.AWAITING_DECISION),
      event(5, S.AWAITING_DECISION, S.FOLLOW_UP, 'dentist'),
      event(6, S.FOLLOW_UP, S.READY_FOR_DESIGN, 'Dana', {
        kind: 'follow_up_resolved',
        outcome: 'PROCEED',
      }),
      event(7, S.READY_FOR_DESIGN, S.SHIPPED, 'Dana', { kind: 'shipped' }),
    ]);
    expect(labelled(steps).slice(4)).toEqual([
      'Decided',
      'Follow-up recorded by Dana',
      'Shipped',
    ]);
  });
});
