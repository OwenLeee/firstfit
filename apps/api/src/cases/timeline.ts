import { CaseStatus } from '../generated/prisma/enums.js';
import type { CaseTimelineStepDto } from './dto.js';

type TimelineEvent = {
  seq: number;
  fromStatus: CaseStatus | null;
  toStatus: CaseStatus;
  actor: string;
  payload: unknown;
  createdAt: Date;
};

const QC_RESULTS: CaseStatus[] = [
  CaseStatus.QC_PASSED,
  CaseStatus.QC_FLAGGED,
  CaseStatus.RX_REVIEW,
];

/** "Rescan received" for run 2, "Rescan 2 received" for run 3, and so on. */
function rescanReceived(run: number): string {
  const n = run - 1;
  return n === 1 ? 'Rescan received' : `Rescan ${n} received`;
}

/**
 * A step's label named after its run: "QC done" for run 1, "QC done (rescan)"
 * for run 2, "QC done (rescan 2)" for run 3.
 */
function forRun(label: string, run: number): string {
  if (run <= 1) return label;
  const n = run - 1;
  return n === 1 ? `${label} (rescan)` : `${label} (rescan ${n})`;
}

/** The steps after design, by the `kind` of the event that records them. */
const AFTER_SHIPPING: Record<string, string> = {
  shipped: 'Shipped',
  remake_logged: 'Remake logged',
  remake_decided: 'Remake decided',
};

/**
 * Payload kind of the QC events on a case checked by hand outside FirstFit,
 * with no QC run. No endpoint writes it; only the generated history has it.
 */
export const QC_OUTSIDE_FIRSTFIT = 'qc_outside_firstfit';

const qcDone = (run: number) => forRun('QC done', run);
const notifiedLabel = (run: number) => forRun('Dentist notified', run);
const decidedLabel = (run: number) => forRun('Decided', run);

/**
 * The case's steps in time order, built from its event log: one QC result,
 * notification and decision per run, each Rx confirm where it happened,
 * the lab's record of a follow-up call, and shipping and a remake.
 * "Dentist notified" appears only for a run whose decision was sent or is
 * pending (QC_FLAGGED, PENDING_REVIEW), at most once per run.
 * Steps the current run has not reached yet follow with `at: null`.
 */
export function buildTimeline(
  c: { status: CaseStatus; scanSubmittedAt: Date; ingestedAt: Date },
  events: TimelineEvent[],
): CaseTimelineStepDto[] {
  const steps: CaseTimelineStepDto[] = [
    {
      key: 'scan-submitted',
      label: 'Scan submitted',
      at: c.scanSubmittedAt.toISOString(),
    },
    { key: 'ingested', label: 'Ingested', at: c.ingestedAt.toISOString() },
  ];
  let run = 0;
  let hasQc = false;
  let notified = false;
  let decided = false;

  for (const e of events) {
    const at = e.createdAt.toISOString();
    const payload = (e.payload ?? {}) as Record<string, unknown>;
    const runNumber = Math.max(run, 1);
    if (payload.kind === QC_OUTSIDE_FIRSTFIT) {
      // One step for the hand check, named once it is done.
      if (e.toStatus !== CaseStatus.QC_RUNNING) {
        hasQc = true;
        steps.push({
          key: `qc-outside-${e.seq}`,
          label: 'Checked by hand outside FirstFit',
          at,
          runNumber,
        });
      }
    } else if (
      e.toStatus === CaseStatus.QC_RUNNING &&
      e.fromStatus !== e.toStatus
    ) {
      run += 1;
      hasQc = notified = decided = false;
      if (run > 1) {
        steps.push({
          key: `rescan-${e.seq}`,
          label: rescanReceived(run),
          at,
          runNumber: run,
        });
      }
    } else if (
      typeof payload.kind === 'string' &&
      Object.hasOwn(AFTER_SHIPPING, payload.kind)
    ) {
      steps.push({
        key: `${payload.kind}-${e.seq}`,
        label: AFTER_SHIPPING[payload.kind]!,
        at,
        runNumber,
      });
    } else if (payload.kind === 'follow_up_resolved') {
      steps.push({
        key: `follow-up-${e.seq}`,
        label: `Follow-up recorded by ${e.actor}`,
        at,
        runNumber,
      });
    } else if (
      payload.kind === 'rx_confirmed' ||
      (e.fromStatus === CaseStatus.RX_REVIEW &&
        typeof payload.confirmed_by === 'string')
    ) {
      steps.push({
        key: `rx-confirmed-${e.seq}`,
        label: `Rx confirmed by ${e.actor}`,
        at,
        runNumber,
      });
    } else if (
      e.fromStatus === CaseStatus.QC_RUNNING &&
      QC_RESULTS.includes(e.toStatus)
    ) {
      hasQc = true;
      steps.push({
        key: `qc-done-${e.seq}`,
        label: qcDone(runNumber),
        at,
        runNumber,
      });
    } else if (e.toStatus === CaseStatus.AWAITING_DECISION) {
      // One notification per run's decision, however often it is logged.
      if (notified) continue;
      notified = true;
      steps.push({
        key: `notified-${e.seq}`,
        label: notifiedLabel(runNumber),
        at,
        runNumber,
      });
    } else if (e.fromStatus === CaseStatus.AWAITING_DECISION) {
      decided = true;
      steps.push({
        key: `decided-${e.seq}`,
        label: decidedLabel(runNumber),
        at,
        runNumber,
      });
    }
  }

  // The next step the case can reach; none once it is past notifying or
  // deciding, or when it waits on something outside this list. RX_REVIEW
  // waits on a technician's confirm, not on the dentist: whether a decision
  // follows depends on that confirm.
  const runNumber = Math.max(run, 1);
  const waiting = (key: string, label: string) =>
    steps.push({ key: `${key}-${runNumber}`, label, at: null, runNumber });
  switch (c.status) {
    case CaseStatus.RECEIVED:
    case CaseStatus.QC_RUNNING:
      if (!hasQc) waiting('qc-done', qcDone(runNumber));
      break;
    case CaseStatus.QC_FLAGGED:
    case CaseStatus.PENDING_REVIEW:
      if (!notified) waiting('notified', notifiedLabel(runNumber));
      break;
    case CaseStatus.AWAITING_DECISION:
      if (!decided) waiting('decided', decidedLabel(runNumber));
      break;
    default:
      break;
  }
  return steps;
}
