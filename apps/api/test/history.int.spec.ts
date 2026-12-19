import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { verifyCaseLog } from '../src/cases/case-log.js';
import { computeDecisionHash } from '../src/decisions/decision-hash.js';
import {
  CaseFileKind,
  CaseStatus,
  DecidedBy,
  DecisionChoice,
  GuaranteeStatus,
  QcFindingType,
} from '../src/generated/prisma/enums.js';
import {
  generateHistory,
  type HistoryPlan,
} from '../src/history/generate-history.js';
import {
  seedRemakeWalkthroughCase,
  walkthroughTimes,
} from '../src/history/remake-walkthrough-case.js';
import { writeHistory } from '../src/history/write-history.js';
import {
  resetCaseData,
  seedReferenceData,
  REFERENCE_IDS,
} from '../src/reference/reference-data.js';
import { StorageService } from '../src/storage/storage.service.js';
import { clearanceResponse } from './rx-fixtures.js';
import { LabApp, MESSAGE } from './lab-app.js';

/** Writing 2,000 cases takes seconds; Vitest's 5 s default is too short. */
const WRITE_TIMEOUT = 60_000;
const ANCHOR = new Date('2026-12-18T09:00:00Z');

const lab = new LabApp();
const storage = new StorageService();
const plan: HistoryPlan = generateHistory({
  anchor: ANCHOR,
  labId: REFERENCE_IDS.lab,
});
let scanPrefix = '';
/** A case id of its own, so the test never writes the walkthrough case's files. */
const walkthroughId = randomUUID();
const SCAN_FILES = ['prep.stl', 'opposing.stl', 'case.json'] as const;

/** The real flagged scan when it is on disk, else small stand-in files. */
function scanFile(name: string): Uint8Array {
  const real = new URL(
    `../../../data/cases/b2b-flagged/${name}`,
    import.meta.url,
  );
  if (existsSync(real)) return readFileSync(real);
  if (name === 'case.json') {
    return new TextEncoder().encode(
      JSON.stringify({
        roi: { center: [-27.7, -4.32, -5.73], radius_mm: 5 },
        toothFdi: 36,
      }),
    );
  }
  return new TextEncoder().encode(`solid ${name}\nendsolid\n`);
}

async function seedAll(): Promise<void> {
  await resetCaseData(lab.prisma);
  await seedReferenceData(lab.prisma);
  await writeHistory(lab.prisma, plan);
  await seedRemakeWalkthroughCase({
    prisma: lab.prisma,
    storage,
    engine: lab.engine as never,
    anchor: ANCHOR,
    scanPrefix,
    caseId: walkthroughId,
  });
}

/** Every case-side id, by table, sorted. */
async function ids() {
  const p = lab.prisma;
  const sorted = (rows: { id: string }[]) => rows.map((r) => r.id).sort();
  return {
    cases: sorted(await p.case.findMany({ select: { id: true } })),
    runs: sorted(await p.qcRun.findMany({ select: { id: true } })),
    findings: sorted(await p.qcFinding.findMany({ select: { id: true } })),
    decisions: sorted(await p.decision.findMany({ select: { id: true } })),
    events: sorted(await p.caseEvent.findMany({ select: { id: true } })),
    remakes: sorted(await p.remake.findMany({ select: { id: true } })),
    files: sorted(await p.caseFile.findMany({ select: { id: true } })),
  };
}

let firstIds: Awaited<ReturnType<typeof ids>>;

beforeAll(async () => {
  await lab.setup();
  await lab.reset();
  scanPrefix = `test-history/${randomUUID()}/`;
  for (const name of SCAN_FILES) {
    await storage.putObject(
      scanPrefix + name,
      scanFile(name),
      name.endsWith('.json') ? 'application/json' : 'model/stl',
    );
  }
  lab.engine.clearance.mockResolvedValue(clearanceResponse(0.6));
  await seedAll();
  firstIds = await ids();
}, WRITE_TIMEOUT);

afterAll(async () => {
  // The shared reset leaves only the reference doctors behind.
  await lab.reset();
  for (const name of SCAN_FILES) await storage.deleteObject(scanPrefix + name);
  for (const name of ['prep.stl', 'opposing.stl']) {
    await storage.deleteObject(`cases/${walkthroughId}/seed/${name}`);
  }
  await lab.teardown();
}, WRITE_TIMEOUT);

describe('synthetic history', () => {
  it('writing the plan gives 2,000 synthetic cases that all pass the log check', async () => {
    const cases = await lab.prisma.case.findMany({
      where: { id: { not: walkthroughId } },
      include: {
        events: { orderBy: { seq: 'asc' } },
        decisions: true,
      },
    });
    expect(cases).toHaveLength(2000);
    const planned = new Map(plan.cases.map((c) => [c.id, c]));
    for (const c of cases) {
      expect(c.synthetic).toBe(true);
      const sent = c.decisions
        .filter((d) => d.sentAt !== null)
        .map((d) => ({ ...d, sentAt: d.sentAt! }));
      expect(verifyCaseLog(c.events, c.status, sent), c.id).toEqual({
        valid: true,
        brokenAtSeq: null,
      });
      // Back-dated as planned, not stamped by the database.
      const p = planned.get(c.id)!;
      expect(c.createdAt).toEqual(p.createdAt);
      expect(c.updatedAt).toEqual(c.events.at(-1)!.createdAt);
      expect(c.createdAt < ANCHOR).toBe(true);
    }
    const remakes = await lab.prisma.remake.findMany();
    expect(remakes).toHaveLength(plan.remakes.length);
    expect(remakes.every((r) => r.loggedAt < ANCHOR)).toBe(true);
  });

  it('the walkthrough case is SHIPPED, EXCLUDED, tooth 36, Dr. A. Lee, synthetic, and the newest shipped case', async () => {
    const c = await lab.prisma.case.findUniqueOrThrow({
      where: { id: walkthroughId },
      include: { doctor: true },
    });
    expect(c).toMatchObject({
      status: CaseStatus.SHIPPED,
      guaranteeStatus: GuaranteeStatus.EXCLUDED,
      toothFdi: 36,
      synthetic: true,
      rxNotes: '#36 zirconia crown, A2',
    });
    expect(c.doctor.displayName).toBe('Dr. A. Lee');
    expect(c.shippedAt).toEqual(walkthroughTimes(ANCHOR).shippedAt);
    const newest = await lab.prisma.case.findFirstOrThrow({
      where: { shippedAt: { not: null } },
      orderBy: { shippedAt: 'desc' },
    });
    expect(newest.id).toBe(walkthroughId);
  });

  it('the walkthrough case has a heatmap file, a 0.60 mm run and a decided PROCEED decision whose hash matches', async () => {
    const c = await lab.prisma.case.findUniqueOrThrow({
      where: { id: walkthroughId },
      include: {
        files: true,
        qcRuns: { include: { findings: true } },
        decisions: true,
        events: { orderBy: { seq: 'asc' } },
      },
    });
    const heatmap = c.files.find((f) => f.kind === CaseFileKind.HEATMAP)!;
    expect(heatmap.storageKey).toBe(`qc/${'a'.repeat(64)}.glb`);
    expect(c.files.map((f) => f.storageKey).sort()).toEqual([
      `cases/${walkthroughId}/seed/opposing.stl`,
      `cases/${walkthroughId}/seed/prep.stl`,
      heatmap.storageKey,
    ]);
    expect(c.qcRuns).toHaveLength(1);
    const [run] = c.qcRuns;
    expect(run.minClearanceMm).toBe(0.6);
    expect(run.heatmapFileId).toBe(heatmap.id);
    const times = walkthroughTimes(ANCHOR);
    expect(run.clearanceDoneAt).toEqual(times.measuredAt);
    expect(run.findings).toHaveLength(1);
    expect(run.findings[0]).toMatchObject({
      type: QcFindingType.CLEARANCE,
      measuredMm: 0.6,
      thresholdMm: 1.0,
      severity: 'MEDIUM',
    });
    expect(c.guaranteeExcludedFindingId).toBe(run.findings[0].id);

    expect(c.decisions).toHaveLength(1);
    const [d] = c.decisions;
    expect(d).toMatchObject({
      status: 'DECIDED',
      approvalMode: 'AUTO_POLICY',
      policyId: REFERENCE_IDS.policy3,
      choice: DecisionChoice.PROCEED,
      decidedBy: DecidedBy.DENTIST,
      decidedAt: times.decidedAt,
      sentAt: times.sentAt,
    });
    expect(d.finalMessage).toEqual(MESSAGE);
    expect(d.hash).toBe(
      computeDecisionHash({ ...d, sentAt: d.sentAt!.toISOString() }),
    );
    expect(lab.engine.renderMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        template_id: 'clearance-below-threshold',
        version: 1,
        finding_id: run.findings[0].id,
        values: expect.objectContaining({ tooth_fdi: 36, measured_mm: 0.6 }),
      }),
    );
    expect(c.events.map((e) => e.toStatus)).toEqual([
      CaseStatus.RECEIVED,
      CaseStatus.QC_RUNNING,
      CaseStatus.QC_FLAGGED,
      CaseStatus.AWAITING_DECISION,
      CaseStatus.READY_FOR_DESIGN,
      CaseStatus.SHIPPED,
    ]);
    expect(c.events[3].payload).toMatchObject({
      decision_id: d.id,
      decision_hash: d.hash,
    });
    expect(c.events[5].payload).toMatchObject({
      guarantee_status: 'EXCLUDED',
    });
    // The case's own times are its events' times, so the timeline and the
    // event log agree.
    expect(c.events.map((e) => e.createdAt)).toEqual([
      c.createdAt,
      times.startedAt,
      c.qcDoneAt,
      c.notifiedAt,
      c.decidedAt,
      c.shippedAt,
    ]);
    expect(c.ingestedAt).toEqual(c.createdAt);
    expect(c.scanSubmittedAt).toEqual(times.scannedAt);
  });

  it('GET /cases/:id for the walkthrough case reports a valid log check', async () => {
    const res = await lab.http().get(`/cases/${walkthroughId}`).expect(200);
    expect(res.body.chain).toEqual({ valid: true, brokenAtSeq: null });
    expect(res.body.status).toBe('SHIPPED');
    expect(res.body.synthetic).toBe(true);
  });
});

describe('writing the history again', () => {
  beforeAll(async () => {
    await seedAll();
  }, WRITE_TIMEOUT);

  it('reset then write twice gives the same counts and ids', async () => {
    const again = await ids();
    expect(again).toEqual(firstIds);
    expect(again.cases).toHaveLength(2001);
  });
});
