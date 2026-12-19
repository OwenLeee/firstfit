import { verifyChain } from '../cases/case-hash.js';
import { verifyCaseLog, type SentDecision } from '../cases/case-log.js';
import { canTransition } from '../cases/case-state.js';
import {
  CaseStatus,
  DecisionChoice,
  GuaranteeSuggestion,
  QcFindingType,
  RemakeOutcome,
} from '../generated/prisma/enums.js';
import { REFERENCE_IDS } from '../reference/reference-data.js';
import { REASON_GROUP } from '../remakes/remake-rules.js';
import { HISTORY_DOCTORS } from './doctors.js';
import {
  generateHistory,
  type HistoryPlan,
  PROCEEDED_REMAKE_RATE,
  QC_OUTSIDE_FIRSTFIT,
} from './generate-history.js';
import { walkthroughTimes } from './remake-walkthrough-case.js';

const ANCHOR = new Date('2026-12-18T09:00:00Z');
const DAY = 86_400_000;
const daysBefore = (n: number) => new Date(ANCHOR.getTime() - n * DAY);
const LAB_ID = REFERENCE_IDS.lab;

const plan = generateHistory({ anchor: ANCHOR, labId: LAB_ID });

function groupBy<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return m;
}

const eventsByCase = groupBy(plan.events, (e) => e.caseId);
const runsByCase = groupBy(plan.runs, (r) => r.caseId);
const decisionsByCase = groupBy(plan.decisions, (d) => d.caseId);
const findingsByRun = groupBy(plan.findings, (f) => f.qcRunId);

function sentDecisions(caseId: string): SentDecision[] {
  return (decisionsByCase.get(caseId) ?? [])
    .filter((d) => d.sentAt !== null)
    .map((d) => ({
      id: d.id,
      caseId: d.caseId,
      qcRunId: d.qcRunId,
      approvalMode: d.approvalMode,
      policyId: d.policyId,
      templateId: d.templateId,
      templateVersion: d.templateVersion,
      language: d.language,
      findingIds: d.findingIds,
      finalMessage: d.finalMessage,
      sentAt: d.sentAt!,
      hash: d.hash,
    }));
}

/** Whether the case's first run was clearance-flagged; null with no run. */
function firstRunFlagged(caseId: string): boolean | null {
  const first = runsByCase.get(caseId)?.find((r) => r.attempt === 1);
  if (!first?.clearanceDoneAt) return null;
  return (findingsByRun.get(first.id) ?? []).some(
    (f) => f.type === QcFindingType.CLEARANCE,
  );
}

/** Lee's (k + 20 × lab rate) ÷ (n + 20) against the lab's rate in [from, to]. */
function flagRates(from: Date, to: Date) {
  const inWindow = plan.cases.filter(
    (c) => c.scanSubmittedAt >= from && c.scanSubmittedAt <= to,
  );
  const count = (cases: typeof inWindow) => {
    const flags = cases
      .map((c) => firstRunFlagged(c.id))
      .filter((f): f is boolean => f !== null);
    return { k: flags.filter(Boolean).length, n: flags.length };
  };
  const lab = count(inWindow);
  const lee = count(
    inWindow.filter((c) => c.doctorId === REFERENCE_IDS.doctorLee),
  );
  const labRate = lab.k / lab.n;
  return { labRate, lee, adjusted: (lee.k + 20 * labRate) / (lee.n + 20) };
}

function proceededAfterFlag(plan: HistoryPlan) {
  return plan.cases.filter(
    (c) =>
      c.guaranteeStatus === 'EXCLUDED' &&
      (runsByCase.get(c.id) ?? []).some((r) =>
        (findingsByRun.get(r.id) ?? []).some(
          (f) => f.type === QcFindingType.CLEARANCE,
        ),
      ),
  );
}

/** Every string anywhere in a value: object keys are not text, values are. */
function* strings(value: unknown): Generator<string> {
  if (typeof value === 'string') yield value;
  else if (Array.isArray(value)) for (const v of value) yield* strings(v);
  else if (
    value !== null &&
    typeof value === 'object' &&
    !(value instanceof Date)
  ) {
    for (const v of Object.values(value)) yield* strings(v);
  }
}

describe('generateHistory', () => {
  it('same seed and anchor give identical plans', () => {
    const again = generateHistory({ anchor: ANCHOR, labId: LAB_ID });
    expect(again).toEqual(plan);
  });

  it('2,000 cases from 30 doctors', () => {
    expect(plan.cases).toHaveLength(2000);
    expect(HISTORY_DOCTORS).toHaveLength(30);
    expect(plan.doctors).toEqual(HISTORY_DOCTORS);
    const ids = new Set(plan.cases.map((c) => c.doctorId));
    expect(ids).toEqual(new Set(HISTORY_DOCTORS.map((d) => d.id)));
    expect(plan.cases.every((c) => c.synthetic && c.labId === LAB_ID)).toBe(
      true,
    );
    expect(new Set(plan.cases.map((c) => c.id)).size).toBe(2000);
  });

  it('every chain verifies and every step is a legal transition', () => {
    for (const c of plan.cases) {
      const events = eventsByCase.get(c.id)!;
      expect(verifyChain(events), c.id).toEqual({
        valid: true,
        brokenAtSeq: null,
      });
      for (const e of events) {
        if (e.fromStatus === null) expect(e.toStatus).toBe(CaseStatus.RECEIVED);
        else
          expect(
            canTransition(e.fromStatus, e.toStatus),
            `${e.fromStatus}->${e.toStatus}`,
          ).toBe(true);
        expect((e.payload as { synthetic?: unknown }).synthetic).toBe(true);
      }
    }
  });

  it('every case passes verifyCaseLog with its status and its sent decisions', () => {
    let sent = 0;
    for (const c of plan.cases) {
      const decisions = sentDecisions(c.id);
      sent += decisions.length;
      expect(
        verifyCaseLog(eventsByCase.get(c.id)!, c.status, decisions),
        c.id,
      ).toEqual({
        valid: true,
        brokenAtSeq: null,
      });
    }
    expect(sent).toBeGreaterThan(100);
  });

  it('editing a sent message in the plan fails verifyCaseLog at the send event', () => {
    const d = plan.decisions.find((x) => x.sentAt !== null)!;
    const c = plan.cases.find((x) => x.id === d.caseId)!;
    const events = eventsByCase.get(c.id)!;
    const sendEvent = events.find(
      (e) =>
        (e.payload as Record<string, unknown>).decision_id === d.id &&
        (e.payload as Record<string, unknown>).decision_hash !== undefined,
    )!;
    expect(sendEvent.toStatus).toBe(CaseStatus.AWAITING_DECISION);
    const edited = sentDecisions(c.id).map((x) =>
      x.id === d.id
        ? {
            ...x,
            finalMessage: {
              ...(x.finalMessage as object),
              body: 'Edited after sending.',
            },
          }
        : x,
    );
    expect(verifyCaseLog(events, c.status, edited)).toEqual({
      valid: false,
      brokenAtSeq: sendEvent.seq,
    });
  });

  it('final statuses are only SHIPPED and REMAKE_IN_PROGRESS', () => {
    const statuses = new Set(plan.cases.map((c) => c.status));
    expect(statuses).toEqual(
      new Set([CaseStatus.SHIPPED, CaseStatus.REMAKE_IN_PROGRESS]),
    );
    for (const c of plan.cases) {
      expect(eventsByCase.get(c.id)!.at(-1)!.toStatus).toBe(c.status);
    }
    const remade = new Set(plan.remakes.map((r) => r.caseId));
    for (const c of plan.cases) {
      expect(c.status === CaseStatus.REMAKE_IN_PROGRESS).toBe(remade.has(c.id));
    }
  });

  it('every shippedAt is before anchor minus 22 days', () => {
    for (const c of plan.cases) {
      expect(c.shippedAt).not.toBeNull();
      expect(c.shippedAt!.getTime()).toBeLessThan(daysBefore(22).getTime());
      const shipped = eventsByCase
        .get(c.id)!
        .find((e) => e.toStatus === CaseStatus.SHIPPED)!;
      expect(shipped.createdAt).toEqual(c.shippedAt);
    }
  });

  it('every scan arrives and every case ships between 08:00 and 18:00 local time', () => {
    const minutes = (d: Date) => d.getHours() * 60 + d.getMinutes();
    for (const c of plan.cases) {
      for (const at of [c.scanSubmittedAt, c.shippedAt!]) {
        expect(minutes(at)).toBeGreaterThanOrEqual(8 * 60);
        expect(minutes(at)).toBeLessThan(18 * 60);
      }
    }
  });

  it('every case ships 4 to 11 days after its last QC', () => {
    const days = plan.cases.map(
      (c) => (c.shippedAt!.getTime() - c.qcDoneAt!.getTime()) / DAY,
    );
    expect(Math.min(...days)).toBeGreaterThanOrEqual(4);
    expect(Math.max(...days)).toBeLessThanOrEqual(11);
  });

  it('the walkthrough case ships after every history case', () => {
    const walkthrough = walkthroughTimes(ANCHOR).shippedAt.getTime();
    for (const c of plan.cases) {
      expect(c.shippedAt!.getTime()).toBeLessThan(walkthrough);
    }
  });

  it('Lee has at least 40 cases and at least 25 scanned between anchor minus 76 days and anchor minus 25 days', () => {
    const lee = plan.cases.filter(
      (c) => c.doctorId === REFERENCE_IDS.doctorLee,
    );
    expect(lee.length).toBeGreaterThanOrEqual(40);
    const recent = lee.filter(
      (c) =>
        c.scanSubmittedAt >= daysBefore(76) &&
        c.scanSubmittedAt <= daysBefore(25),
    );
    expect(recent.length).toBeGreaterThanOrEqual(25);
  });

  it("Lee's adjusted clearance flag rate is at least 1.5 times the lab's over the last 90 days and over anchor minus 76 days to anchor", () => {
    for (const [from, to] of [
      [daysBefore(90), ANCHOR],
      [daysBefore(76), ANCHOR],
    ]) {
      const r = flagRates(from, to);
      expect(r.lee.n).toBeGreaterThanOrEqual(25);
      expect(r.adjusted).toBeGreaterThanOrEqual(1.5 * r.labRate);
    }
  });

  it('every date in the plan is set, in order within its case, and before the anchor', () => {
    const allDates: Date[] = [];
    for (const rows of [
      plan.cases,
      plan.runs,
      plan.findings,
      plan.decisions,
      plan.events,
      plan.remakes,
    ]) {
      for (const row of rows) {
        for (const v of Object.values(row))
          if (v instanceof Date) allDates.push(v);
      }
    }
    expect(
      allDates.every((d) => !Number.isNaN(d.getTime()) && d < ANCHOR),
    ).toBe(true);
    expect(allDates.every((d) => d.getTime() % 1 === 0)).toBe(true);

    const remakeByCase = new Map(plan.remakes.map((r) => [r.caseId, r]));
    for (const c of plan.cases) {
      const events = eventsByCase.get(c.id)!;
      const first = events[0].createdAt;
      const last = events.at(-1)!.createdAt;
      expect(
        c.createdAt >= c.scanSubmittedAt && c.ingestedAt >= c.scanSubmittedAt,
      ).toBe(true);
      expect(c.createdAt.getTime() - c.scanSubmittedAt.getTime()).toBeLessThan(
        60_000,
      );
      expect(first).toEqual(c.createdAt);
      expect(c.updatedAt).toEqual(last);
      const at = (to: CaseStatus) =>
        events.filter((e) => e.toStatus === to).map((e) => e.createdAt);
      const qc = events.filter(
        (e) =>
          e.fromStatus === CaseStatus.QC_RUNNING &&
          (e.toStatus === CaseStatus.QC_PASSED ||
            e.toStatus === CaseStatus.QC_FLAGGED),
      );
      expect(c.qcDoneAt).toEqual(qc.at(-1)!.createdAt);
      if (c.notifiedAt)
        expect(at(CaseStatus.AWAITING_DECISION)).toContainEqual(c.notifiedAt);
      const decided = events.filter(
        (e) =>
          e.fromStatus === CaseStatus.AWAITING_DECISION && e.actor !== 'system',
      );
      expect(c.decidedAt).toEqual(decided.at(-1)?.createdAt ?? null);

      const runs = (runsByCase.get(c.id) ?? []).sort(
        (a, b) => a.attempt - b.attempt,
      );
      let prev = c.createdAt;
      for (const r of runs) {
        expect(r.startedAt >= prev && r.clearanceDoneAt! >= r.startedAt).toBe(
          true,
        );
        for (const f of findingsByRun.get(r.id) ?? [])
          expect(f.createdAt >= r.clearanceDoneAt!).toBe(true);
        prev = r.clearanceDoneAt!;
      }
      const decisions = (decisionsByCase.get(c.id) ?? []).sort(
        (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
      );
      for (const [i, d] of decisions.entries()) {
        if (i > 0) expect(d.createdAt > decisions[i - 1].decidedAt!).toBe(true);
        expect(d.sentAt! >= d.createdAt && d.decidedAt! > d.sentAt!).toBe(true);
      }
      const remake = remakeByCase.get(c.id);
      if (remake) {
        expect(
          remake.loggedAt > c.shippedAt! && remake.decidedAt! > remake.loggedAt,
        ).toBe(true);
        expect(remake.decidedAt).toEqual(last);
        expect(at(CaseStatus.REMAKE_REVIEW)).toEqual([remake.loggedAt]);
      }
    }
  });

  it('Call me cases leave FOLLOW_UP through a follow_up_resolved event and their decision stays CALL_ME', () => {
    let calls = 0;
    for (const c of plan.cases) {
      const events = eventsByCase.get(c.id)!;
      for (const [i, e] of events.entries()) {
        if (e.toStatus !== CaseStatus.FOLLOW_UP) continue;
        calls += 1;
        const next = events[i + 1];
        const p = next.payload as Record<string, unknown>;
        expect(p.kind).toBe('follow_up_resolved');
        expect(['M. Ortiz', 'J. Park']).toContain(next.actor);
        expect(p.recorded_by).toBe(next.actor);
        expect(['RESCAN', 'PROCEED']).toContain(p.outcome);
        expect(next.toStatus).toBe(
          p.outcome === 'PROCEED'
            ? CaseStatus.READY_FOR_DESIGN
            : CaseStatus.ON_HOLD,
        );
        expect(typeof p.note === 'string' && p.note.length > 0).toBe(true);
        expect(p.decision_hash).toBeUndefined();
        const gap = next.createdAt.getTime() - e.createdAt.getTime();
        expect(gap).toBeGreaterThanOrEqual(DAY);
        expect(gap).toBeLessThanOrEqual(3 * DAY);
        const d = plan.decisions.find((x) => x.id === p.decision_id)!;
        expect(d.status).toBe('DECIDED');
        expect(d.choice).toBe(DecisionChoice.CALL_ME);
        if (p.outcome === 'PROCEED') {
          const finding = plan.findings.find(
            (f) =>
              f.qcRunId === d.qcRunId && f.type === QcFindingType.CLEARANCE,
          )!;
          expect(c.guaranteeStatus).toBe('EXCLUDED');
          expect(c.guaranteeExcludedFindingId).toBe(finding.id);
        }
      }
    }
    expect(calls).toBeGreaterThan(5);
  });

  it('between 4% and 10% of proceeded-after-flag cases have a clearance remake', () => {
    const proceeded = proceededAfterFlag(plan);
    const clearanceRemade = new Set(
      plan.remakes
        .filter((r) => REASON_GROUP[r.reason] === 'clearance')
        .map((r) => r.caseId),
    );
    const k = proceeded.filter((c) => clearanceRemade.has(c.id)).length;
    expect(proceeded.length).toBeGreaterThan(50);
    expect(k / proceeded.length).toBeGreaterThanOrEqual(0.04);
    expect(k / proceeded.length).toBeLessThanOrEqual(0.1);
    expect(PROCEEDED_REMAKE_RATE).toBe(0.07);
  });

  it('any clearance remake on a lab-recorded proceed carries the technician-judges suggestion', () => {
    const labProceeded = new Set(
      plan.events
        .filter(
          (e) =>
            (e.payload as Record<string, unknown>).kind ===
              'follow_up_resolved' &&
            (e.payload as Record<string, unknown>).outcome === 'PROCEED',
        )
        .map((e) => e.caseId),
    );
    const matching = plan.remakes.filter(
      (r) =>
        labProceeded.has(r.caseId) && REASON_GROUP[r.reason] === 'clearance',
    );
    expect(matching.length).toBeGreaterThan(0);
    for (const r of matching) {
      expect(r.suggestion).toBe(GuaranteeSuggestion.TECHNICIAN_JUDGES);
      expect(
        (r.suggestionBasis as { followUp: unknown }).followUp,
      ).not.toBeNull();
    }
  });

  it('Haddad has 12 cases', () => {
    const haddad = HISTORY_DOCTORS.find(
      (d) => d.displayName === 'Dr. P. Haddad',
    )!;
    expect(plan.cases.filter((c) => c.doctorId === haddad.id)).toHaveLength(12);
  });

  it('each of the four outcomes appears', () => {
    const outcomes = new Set(plan.remakes.map((r) => r.outcome));
    expect(outcomes).toEqual(new Set(Object.values(RemakeOutcome)));
    for (const r of plan.remakes) {
      if (
        r.suggestion === GuaranteeSuggestion.TECHNICIAN_JUDGES ||
        r.override
      ) {
        expect(r.decisionNote).toBeTruthy();
      }
      if (r.outcome === RemakeOutcome.CHARGED_PER_POLICY)
        expect(r.chargeRatePct).toBe(50);
      else expect(r.chargeRatePct).toBeNull();
    }
  });

  it('some remakes have no QC run', () => {
    const noRun = plan.remakes.filter((r) => !runsByCase.has(r.caseId));
    expect(noRun.length).toBeGreaterThan(0);
    expect(
      noRun.filter((r) => REASON_GROUP[r.reason] === 'clearance').length,
    ).toBeGreaterThan(0);
    for (const r of noRun) {
      expect(r.qcRunId).toBeNull();
      expect((r.suggestionBasis as { hasQcRecord: boolean }).hasQcRecord).toBe(
        false,
      );
      if (REASON_GROUP[r.reason] === 'clearance') {
        expect(r.suggestion).toBe(GuaranteeSuggestion.TECHNICIAN_JUDGES);
      }
    }
  });

  it('a case with no QC run says in its log that it was checked by hand', () => {
    const noRun = plan.cases.filter((c) => !runsByCase.has(c.id));
    expect(noRun.length).toBeGreaterThan(0);
    for (const c of noRun) {
      const qc = plan.events.filter(
        (e) =>
          e.caseId === c.id &&
          (e.toStatus === CaseStatus.QC_RUNNING ||
            e.toStatus === CaseStatus.QC_PASSED),
      );
      expect(qc).toHaveLength(2);
      for (const e of qc) {
        expect(e.payload).toMatchObject({
          kind: QC_OUTSIDE_FIRSTFIT,
          note: 'Checked by hand; no FirstFit QC run',
        });
      }
    }
  });

  it('a technician send lists every field as edited, as with no stored draft', () => {
    const sends = plan.events.filter(
      (e) =>
        (e.payload as Record<string, unknown>).approval_mode === 'technician',
    );
    expect(sends.length).toBeGreaterThan(0);
    for (const e of sends) {
      expect((e.payload as Record<string, unknown>).edited_fields).toEqual([
        'subject',
        'body',
        'options',
      ]);
    }
  });

  it('every measured clearance stays on the 0-2.0 mm ruler', () => {
    expect(plan.runs.length).toBeGreaterThan(0);
    for (const r of plan.runs) expect(r.minClearanceMm).toBeLessThanOrEqual(2);
  });

  it('passing readings spread below 2.0 mm, with no pile-up at the top of the ruler', () => {
    const passed = plan.runs.filter(
      (r) =>
        r.minClearanceMm !== null &&
        !(findingsByRun.get(r.id) ?? []).some(
          (f) => f.type === QcFindingType.CLEARANCE,
        ),
    );
    expect(passed.length).toBeGreaterThan(1000);
    const counts = new Map<number, number>();
    for (const r of passed) {
      counts.set(r.minClearanceMm!, (counts.get(r.minClearanceMm!) ?? 0) + 1);
    }
    expect(counts.get(2) ?? 0).toBeLessThanOrEqual(5);
    // The highest reading is no commoner than a typical one.
    const sorted = [...counts.values()].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const top = Math.max(...counts.keys());
    expect(counts.get(top)!).toBeLessThanOrEqual(median);
  });

  it('case short ids (first 8 chars) are unique', () => {
    expect(new Set(plan.cases.map((c) => c.id.slice(0, 8))).size).toBe(2000);
  });

  it('no seed text contains fault, liable or error', () => {
    const banned = /\b(fault|liable|error)\b/i;
    const hits = [...strings(plan)].filter((s) => banned.test(s));
    expect(hits).toEqual([]);
  });
});
