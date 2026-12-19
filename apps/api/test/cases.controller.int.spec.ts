import type { components as apiComponents } from '@firstfit/contracts/api';
import type { components } from '@firstfit/contracts/engine';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { CasesApiModule } from '../src/cases/cases-api.module.js';
import { CaseTransitionsService } from '../src/cases/case-transitions.service.js';
import {
  CaseFileKind,
  CaseStatus,
  FieldSource,
  Material,
  QcFindingType,
  Severity,
} from '../src/generated/prisma/enums.js';
import { BossService } from '../src/jobs/boss.service.js';
import { QUEUES } from '../src/jobs/queues.js';
import {
  REFERENCE_IDS,
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import type { EngineClient } from '../src/qc/engine.client.js';
import { QcDecider } from '../src/qc/qc-decider.service.js';
import { QcQueue } from '../src/qc/qc.queue.js';
import { QcWorker } from '../src/qc/qc.worker.js';
import { Sweeper } from '../src/qc/sweeper.js';
import {
  DECISION_ROUTER,
  type DecisionRouter,
} from '../src/qc/decision-router.js';
import { DraftWorker } from '../src/decisions/draft.worker.js';
import { RxExtractionStatus } from '../src/generated/prisma/enums.js';
import { conflictRx, STORYLINE_NOTES, storylineRx } from './rx-fixtures.js';

/** Leaves flagged cases where they are (these tests stop at QC_FLAGGED). */
const noRouter: DecisionRouter = {
  route: () => Promise.resolve('skipped'),
  sendDraftJob: () => Promise.resolve(null),
};

type CaseDetail = apiComponents['schemas']['CaseDetailDto'];
type CasePage = apiComponents['schemas']['CasePageDto'];
type ClearanceResponse = components['schemas']['ClearanceResponse'];

const ROI = {
  center: [12, 0, 0] as [number, number, number],
  radius_mm: 4.2,
};
const HEATMAP_KEY = `qc/${'a'.repeat(64)}.glb`;

function engineResponse(minMm: number): ClearanceResponse {
  return {
    input_hash: 'a'.repeat(64),
    min_clearance_mm: minMm,
    min_point: [12, 0.5, 8],
    roi_vertex_count: 321,
    heatmap_key: HEATMAP_KEY,
    elapsed_ms: 42,
    cached: false,
    warnings: [],
  };
}

// The HTTP layer runs on the real CasesApiModule (Prisma, storage presigning,
// pg-boss queue) against the test database. The QC worker and sweeper are
// replaced and flagged cases are not routed, so no job is consumed and no
// engine is called while the app is up.
describe('CasesController (integration)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let transitions: CaseTransitionsService;
  let queue: QcQueue;
  let boss: BossService;
  let decider: QcDecider;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [CasesApiModule],
    })
      .overrideProvider(QcWorker)
      .useValue({})
      .overrideProvider(Sweeper)
      .useValue({})
      .overrideProvider(DECISION_ROUTER)
      .useValue(noRouter)
      .overrideProvider(DraftWorker)
      .useValue({})
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    prisma = app.get(PrismaService);
    transitions = app.get(CaseTransitionsService);
    queue = app.get(QcQueue);
    boss = app.get(BossService);
    decider = app.get(QcDecider);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetCaseData(prisma);
    await seedReferenceData(prisma);
  });

  const http = () => request(app.getHttpServer());

  /** A case in QC_RUNNING with both arches attached, as QcQueue.start leaves it. */
  async function runningCase(): Promise<string> {
    const c = await transitions.createCase({
      labId: REFERENCE_IDS.lab,
      doctorId: REFERENCE_IDS.doctorLee,
      rxStructured: {},
      rxNotes: '',
      scanSubmittedAt: new Date(),
      toothFdi: 36,
      roi: ROI,
      actor: 'tech',
    });
    await prisma.case.update({
      where: { id: c.id },
      data: {
        material: Material.ZIRCONIA,
        materialSource: FieldSource.TECHNICIAN,
      },
    });
    await prisma.caseFile.createMany({
      data: [
        {
          caseId: c.id,
          kind: CaseFileKind.PREP_ARCH,
          storageKey: `cases/${c.id}/prep.stl`,
          sha256: '1'.repeat(64),
        },
        {
          caseId: c.id,
          kind: CaseFileKind.OPPOSING_ARCH,
          storageKey: `cases/${c.id}/opposing.stl`,
          sha256: '2'.repeat(64),
        },
      ],
    });
    await queue.start(c.id);
    return c.id;
  }

  /** Records a QC result for the latest run the way the real worker does, with a stubbed engine. */
  async function runQc(id: string, minMm: number): Promise<void> {
    const engine = {
      clearance: vi.fn().mockResolvedValue(engineResponse(minMm)),
    } as unknown as EngineClient;
    const worker = new QcWorker(prisma, engine, decider, boss, transitions);
    const run = await prisma.qcRun.findFirstOrThrow({
      where: { caseId: id },
      orderBy: { attempt: 'desc' },
    });
    await worker.handle(id, run.id);
  }

  it('GET /cases/:id returns heatmapUrl after QC and chain.valid true', async () => {
    const id = await runningCase();
    await runQc(id, 0.62);

    const res = await http().get(`/cases/${id}`).expect(200);

    const run = await prisma.qcRun.findFirstOrThrow({ where: { caseId: id } });
    expect(res.body).toMatchObject({
      id,
      status: CaseStatus.QC_FLAGGED,
      toothFdi: 36,
      roi: ROI,
      qcRun: { id: run.id, attempt: 1, minClearanceMm: 0.62 },
      minClearanceMm: 0.62,
      thresholdMm: 1.0,
      qcError: null,
      minPoint: [12, 0.5, 8],
      chain: { valid: true, brokenAtSeq: null },
      findings: [
        {
          type: 'CLEARANCE',
          measuredMm: 0.62,
          thresholdMm: 1.0,
          severity: 'MEDIUM',
          point: [12, 0.5, 8],
        },
      ],
    });
    expect(res.body.heatmapUrl).toContain(HEATMAP_KEY);
    expect(res.body.heatmapUrl).toContain('X-Amz-Signature=');
    expect(res.body.opposingUrl).toContain(`cases/${id}/opposing.stl`);
    // Stable identities: the signed URLs change on every request, these do not.
    const files = await prisma.caseFile.findMany({ where: { caseId: id } });
    const fileId = (kind: CaseFileKind) =>
      files.find((f) => f.kind === kind)?.id;
    expect(res.body.heatmapFileId).toBe(fileId(CaseFileKind.HEATMAP));
    expect(res.body.opposingFileId).toBe(fileId(CaseFileKind.OPPOSING_ARCH));
    expect(res.body.events.map((e: { seq: number }) => e.seq)).toEqual([
      1, 2, 3,
    ]);
    expect(res.body.events[2]).toMatchObject({
      fromStatus: CaseStatus.QC_RUNNING,
      toStatus: CaseStatus.QC_FLAGGED,
      actor: 'system',
      payload: { min_clearance_mm: 0.62, threshold_mm: 1.0 },
      prevHash: res.body.events[1].hash,
    });
    expect(res.body.events[2].hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("detail shows only the latest run's findings", async () => {
    const id = await runningCase();
    await runQc(id, 0.62);
    await transitions.transition(
      id,
      CaseStatus.AWAITING_DECISION,
      'system',
      {},
    );
    await transitions.transition(id, CaseStatus.ON_HOLD, 'dentist', {});
    await queue.start(id);
    await runQc(id, 1.2);

    const res = await http().get(`/cases/${id}`).expect(200);

    const run2 = await prisma.qcRun.findFirstOrThrow({
      where: { caseId: id, attempt: 2 },
    });
    expect(res.body).toMatchObject({
      status: CaseStatus.QC_PASSED,
      findings: [],
      minClearanceMm: 1.2,
      minPoint: [12, 0.5, 8],
      qcRun: { id: run2.id, attempt: 2, minClearanceMm: 1.2 },
      heatmapFileId: run2.heatmapFileId,
    });
    expect(await prisma.qcFinding.count({ where: { caseId: id } })).toBe(1);
  });

  it('timeline lists every QC run in order after a rescan', async () => {
    const id = await runningCase();
    await runQc(id, 0.62);
    await transitions.transition(
      id,
      CaseStatus.AWAITING_DECISION,
      'system',
      {},
    );
    await transitions.transition(id, CaseStatus.ON_HOLD, 'dentist', {
      choice: 'RESCAN',
    });
    await queue.start(id);
    await runQc(id, 1.2);

    const res = await http().get(`/cases/${id}`).expect(200);

    const steps = (res.body as CaseDetail).timeline;
    expect(steps.map((s) => s.label)).toEqual([
      'Scan submitted',
      'Ingested',
      'QC done',
      'Dentist notified',
      'Decided',
      'Rescan received',
      'QC done (rescan)',
    ]);
    // The case is QC_PASSED: nothing is left to wait for.
    expect(steps.every((s) => s.at !== null)).toBe(true);
    expect(
      steps
        .filter((s) => s.label.startsWith('QC done'))
        .map((s) => s.runNumber),
    ).toEqual([1, 2]);
    expect(new Set(steps.map((s) => s.key)).size).toBe(steps.length);
    const times = steps.flatMap((s) => (s.at ? [Date.parse(s.at)] : []));
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it('timeline of a first-pass case has nothing waiting', async () => {
    const id = await runningCase();
    await runQc(id, 1.2);

    const res = await http().get(`/cases/${id}`).expect(200);

    const steps = (res.body as CaseDetail).timeline;
    expect(steps.map((s) => s.label)).toEqual([
      'Scan submitted',
      'Ingested',
      'QC done',
    ]);
    expect(steps.every((s) => s.at !== null)).toBe(true);
  });

  it('timeline places an Rx confirm after the notification where it happened', async () => {
    const id = await runningCase();
    await runQc(id, 0.62);
    await transitions.transition(
      id,
      CaseStatus.AWAITING_DECISION,
      'system',
      {},
    );
    await transitions.transitionWith(
      id,
      'Lab technician',
      () =>
        Promise.resolve({
          to: CaseStatus.AWAITING_DECISION,
          payload: { kind: 'rx_confirmed', material: 'ZIRCONIA' },
        }),
      { allowRxConfirm: true },
    );

    const res = await http().get(`/cases/${id}`).expect(200);

    expect(
      (res.body as CaseDetail).timeline.map(
        (s) => `${s.label}${s.at ? '' : ' (waiting)'}`,
      ),
    ).toEqual([
      'Scan submitted',
      'Ingested',
      'QC done',
      'Dentist notified',
      'Rx confirmed by Lab technician',
      'Decided (waiting)',
    ]);
  });

  /**
   * Run 1 flagged at 0.62 mm, sent and put on hold; the rescan measures 1.2 mm
   * and waits in RX_REVIEW on the material.
   */
  async function rescanInRxReview(): Promise<string> {
    const id = await runningCase();
    await runQc(id, 0.62);
    await transitions.transition(
      id,
      CaseStatus.AWAITING_DECISION,
      'system',
      {},
    );
    await transitions.transition(id, CaseStatus.ON_HOLD, 'dentist', {
      choice: 'RESCAN',
    });
    await queue.start(id);
    await prisma.qcRun.updateMany({
      where: { caseId: id, attempt: 2 },
      data: { minClearanceMm: 1.2 },
    });
    await transitions.transition(id, CaseStatus.RX_REVIEW, 'system', {});
    return id;
  }

  const timelineOf = async (id: string) =>
    ((await http().get(`/cases/${id}`).expect(200)).body as CaseDetail)
      .timeline;
  const labelled = (steps: CaseDetail['timeline']) =>
    steps.map((s) => `${s.label}${s.at ? '' : ' (waiting)'}`);
  const RUN_1 = ['Scan submitted', 'Ingested', 'QC done', 'Dentist notified'];

  it('timeline of a rescan in RX_REVIEW waits on nothing from the dentist', async () => {
    const id = await rescanInRxReview();

    expect(labelled(await timelineOf(id))).toEqual([
      ...RUN_1,
      'Decided',
      'Rescan received',
      'QC done (rescan)',
    ]);
  });

  it('timeline of a rescan confirmed to QC_PASSED notifies the dentist once', async () => {
    const id = await rescanInRxReview();
    await decider.confirmRx(id, {
      fields: { material: Material.ZIRCONIA },
      confirmedBy: 'Lab technician',
    });

    expect(labelled(await timelineOf(id))).toEqual([
      ...RUN_1,
      'Decided',
      'Rescan received',
      'QC done (rescan)',
      'Rx confirmed by Lab technician',
    ]);
  });

  it('timeline of a rescan confirmed to a new draft has one dentist step per decision', async () => {
    const id = await rescanInRxReview();
    await decider.confirmRx(id, {
      fields: { material: Material.LITHIUM_DISILICATE },
      confirmedBy: 'Lab technician',
    });
    await transitions.transition(id, CaseStatus.PENDING_REVIEW, 'system', {});

    const steps = await timelineOf(id);
    expect(labelled(steps)).toEqual([
      ...RUN_1,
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

  /** Stores an Rx extraction for the case with the engine response given. */
  async function storeRx(
    id: string,
    response: object,
    notes = STORYLINE_NOTES,
  ): Promise<void> {
    await prisma.case.update({ where: { id }, data: { rxNotes: notes } });
    await prisma.rxExtraction.create({
      data: {
        caseId: id,
        status: RxExtractionStatus.DONE,
        mode: 'mock',
        model: 'mock',
        response,
        latencyMs: 0,
      },
    });
  }

  it('GET /cases/:id returns the material mentions in the Rx notes', async () => {
    const id = await runningCase();
    await storeRx(id, storylineRx());

    const res = await http().get(`/cases/${id}`).expect(200);

    expect((res.body as CaseDetail).rx?.materialMentions).toEqual([
      {
        material: 'zirconia',
        materialName: 'Zirconia',
        tooltip: 'Full-contour zirconia',
        text: 'FCZ',
        start: 4,
        end: 7,
      },
    ]);
  });

  it('GET /cases/:id labels each mentioned material with its capitalised name', async () => {
    const id = await runningCase();
    await storeRx(id, conflictRx(), '#36 emax crown, A2');

    const res = await http().get(`/cases/${id}`).expect(200);

    expect((res.body as CaseDetail).rx?.materialMentions).toEqual([
      {
        material: 'lithium_disilicate',
        materialName: 'Lithium disilicate (e.max)',
        tooltip: 'Lithium disilicate (e.max)',
        text: 'emax',
        start: 4,
        end: 8,
      },
    ]);
  });

  it('GET /cases/:id states each stored Rx issue in plain words', async () => {
    const id = await runningCase();
    const rx = storylineRx();
    // Issues as older extractions stored them: field, type and detail only.
    rx.merge.issues = [
      {
        type: 'rx_conflict',
        field: 'material',
        detail:
          "structured material 'lithium_disilicate' differs from notes 'zirconia'",
      },
      {
        type: 'rx_conflict',
        field: 'fdi',
        detail: 'Rx tooth 46 differs from case tooth 36',
      },
      { type: 'rx_missing', field: 'shade', detail: 'shade not found' },
    ];
    await storeRx(id, rx);
    // No technician has set the material, so its issue is open too.
    await prisma.case.update({
      where: { id },
      data: { material: null, materialSource: null },
    });

    const res = await http().get(`/cases/${id}`).expect(200);

    expect(
      (res.body as CaseDetail).rx?.merge.issues.map((i) => i.text),
    ).toEqual([
      'The form says lithium disilicate (e.max) but the notes say zirconia.',
      'The prescription says tooth 46 but the case is for tooth 36.',
      'No shade was found on the form or in the notes.',
    ]);
  });

  it('GET /cases/:id states each Rx finding in plain words, old rows included', async () => {
    const id = await runningCase();
    await runQc(id, 0.62);
    const run = await prisma.qcRun.findFirstOrThrow({ where: { caseId: id } });
    // Rows as the decider has always stored them: the engine's detail as message.
    await prisma.qcFinding.createMany({
      data: [
        {
          caseId: id,
          qcRunId: run.id,
          type: QcFindingType.RX_CONFLICT,
          severity: Severity.LOW,
          detail: {
            field: 'material',
            message:
              "structured material 'lithium_disilicate' differs from notes 'zirconia'",
          },
        },
        {
          caseId: id,
          qcRunId: run.id,
          type: QcFindingType.RX_LOW_CONFIDENCE,
          severity: Severity.LOW,
          detail: {
            field: 'material',
            message:
              "material 'full_metal' read from notes with confidence 0.40",
          },
        },
      ],
    });

    const res = await http().get(`/cases/${id}`).expect(200);

    const findings = (res.body as CaseDetail).findings;
    expect(Object.fromEntries(findings.map((f) => [f.type, f.text]))).toEqual({
      CLEARANCE: null,
      RX_CONFLICT:
        'The form says lithium disilicate (e.max) but the notes say zirconia.',
      RX_LOW_CONFIDENCE:
        'The notes seem to say full-metal, but not clearly enough to be sure.',
    });
    expect(findings.some((f) => f.text?.includes('_'))).toBe(false);
  });

  /** A case with no material yet, as one waiting on the Rx is. */
  async function unresolvedCase(rx: object | null): Promise<string> {
    const id = await runningCase();
    if (rx) await storeRx(id, rx);
    await prisma.case.update({
      where: { id },
      data: { material: null, materialSource: null },
    });
    return id;
  }

  const rangeOf = async (id: string) =>
    ((await http().get(`/cases/${id}`).expect(200)).body as CaseDetail)
      .thresholdRangeMm;

  it("GET /cases/:id gives the candidate materials' threshold range while the material is unresolved", async () => {
    // conflictRx: zirconia (1.0 mm) or lithium disilicate (1.5 mm).
    const id = await unresolvedCase(conflictRx());

    expect(await rangeOf(id)).toEqual({ min: 1.0, max: 1.5 });
  });

  it("GET /cases/:id gives every lab threshold's range when no material is a candidate", async () => {
    await prisma.labThreshold.update({
      where: {
        labId_material: {
          labId: REFERENCE_IDS.lab,
          material: Material.PFM,
        },
      },
      data: { minOcclusalMm: 2.0 },
    });
    const rx = conflictRx();
    rx.merge.candidate_materials = [];
    const withRx = await unresolvedCase(rx);
    const withoutRx = await unresolvedCase(null);

    expect(await rangeOf(withRx)).toEqual({ min: 1.0, max: 2.0 });
    expect(await rangeOf(withoutRx)).toEqual({ min: 1.0, max: 2.0 });
  });

  it('GET /cases gives the same threshold range as the case detail', async () => {
    const unresolved = await unresolvedCase(conflictRx());
    const set = await runningCase();

    const list = ((await http().get('/cases').expect(200)).body as CasePage)
      .items;
    const rangeIn = (id: string) =>
      list.find((c) => c.id === id)?.thresholdRangeMm;

    expect(rangeIn(unresolved)).toEqual({ min: 1.0, max: 1.5 });
    expect(rangeIn(unresolved)).toEqual(await rangeOf(unresolved));
    expect(rangeIn(set)).toBeNull();
  });

  it('GET /cases/:id has no threshold range once the material is known', async () => {
    const set = await runningCase();
    const resolved = await unresolvedCase(storylineRx());

    expect(await rangeOf(set)).toBeNull();
    expect(await rangeOf(resolved)).toBeNull();
  });

  it('GET /cases/:id has no threshold range once QC applied a threshold', async () => {
    // Flagged below the lowest candidate: the material is still open, but the
    // case was measured against that threshold.
    const id = await unresolvedCase(conflictRx());
    await prisma.case.update({
      where: { id },
      data: { status: CaseStatus.QC_FLAGGED, thresholdMm: 1.0 },
    });

    expect(await rangeOf(id)).toBeNull();
  });

  it('GET /cases/:id labels the merged material, one outside the vocabulary too', async () => {
    const known = await runningCase();
    await storeRx(known, storylineRx());
    const unknown = await runningCase();
    const rx = storylineRx();
    rx.merge.material.value = 'resin_composite';
    await storeRx(unknown, rx);
    const none = await runningCase();
    const empty = storylineRx();
    empty.merge.material.value = null;
    await storeRx(none, empty);

    const labelOf = async (id: string) =>
      ((await http().get(`/cases/${id}`).expect(200)).body as CaseDetail).rx
        ?.mergedMaterialName;
    expect(await labelOf(known)).toBe('Zirconia');
    expect(await labelOf(unknown)).toBe('Resin composite');
    expect(await labelOf(none)).toBeNull();
  });

  it('GET /cases/:id names every material for the Rx card', async () => {
    const id = await runningCase();
    await storeRx(id, storylineRx());

    const res = await http().get(`/cases/${id}`).expect(200);

    expect((res.body as CaseDetail).rx?.materialNames).toEqual({
      ZIRCONIA: 'Zirconia',
      LITHIUM_DISILICATE: 'Lithium disilicate (e.max)',
      PFM: 'PFM',
      FULL_METAL: 'Full-metal',
      OTHER: 'Another material',
    });
  });

  it('GET /cases/:id labels the case material with its capitalised name', async () => {
    const id = await runningCase();
    await prisma.case.update({
      where: { id },
      data: { material: Material.LITHIUM_DISILICATE },
    });

    const res = await http().get(`/cases/${id}`).expect(200);

    expect((res.body as CaseDetail).materialName).toBe(
      'Lithium disilicate (e.max)',
    );
  });

  it('GET /cases/:id has no material mentions for an extraction stored without them', async () => {
    const id = await runningCase();
    const { material_mentions: _, ...older } = storylineRx();
    await storeRx(id, older);

    const res = await http().get(`/cases/${id}`).expect(200);

    expect((res.body as CaseDetail).rx?.materialMentions).toEqual([]);
  });

  it('GET /cases/:id has no heatmap, minimum or pin before QC', async () => {
    const id = await runningCase();

    const res = await http().get(`/cases/${id}`).expect(200);

    expect(res.body).toMatchObject({
      status: CaseStatus.QC_RUNNING,
      qcRun: { attempt: 1, minClearanceMm: null },
      minClearanceMm: null,
      heatmapUrl: null,
      heatmapFileId: null,
      minPoint: null,
      findings: [],
    });
  });

  it('GET /cases/:id reports the first broken seq when the log is tampered', async () => {
    const id = await runningCase();
    await prisma.$executeRaw`UPDATE "CaseEvent" SET actor = 'mallory' WHERE "caseId" = ${id}::uuid AND seq = 2`;

    const res = await http().get(`/cases/${id}`).expect(200);

    expect(res.body.chain).toEqual({ valid: false, brokenAtSeq: 2 });
  });

  it('GET /cases/:id reports a status that disagrees with the log at the last event', async () => {
    const id = await runningCase();
    await prisma.$executeRaw`UPDATE "Case" SET status = 'QC_PASSED' WHERE id = ${id}::uuid`;

    const res = await http().get(`/cases/${id}`).expect(200);

    expect(res.body.chain).toEqual({ valid: false, brokenAtSeq: 2 });
  });

  it('GET /cases/:id checks the log against one snapshot of the case', async () => {
    const id = await runningCase();
    const run = await prisma.qcRun.findFirstOrThrow({ where: { caseId: id } });
    // Another connection commits a sent decision after the case and its events
    // were read but before the sent decisions are. Seen from the later read,
    // it would have no send event and the log would look tampered with.
    let injected = false;
    const original = prisma.$transaction.bind(prisma);
    const spy = vi.spyOn(prisma, '$transaction').mockImplementation(((
      fn: (tx: unknown) => unknown,
      opts: unknown,
    ) =>
      original(
        ((tx: Record<string, unknown>) =>
          fn(
            new Proxy(tx, {
              get(target, prop, receiver) {
                const value = Reflect.get(target, prop, receiver) as unknown;
                if (prop !== 'decision') return value;
                const decision = value as { findMany: (a: unknown) => unknown };
                return {
                  ...decision,
                  findMany: async (args: unknown) => {
                    await prisma.decision.create({
                      data: {
                        caseId: id,
                        qcRunId: run.id,
                        status: 'SENT',
                        approvalMode: 'TECHNICIAN',
                        findingIds: [],
                        language: 'en',
                        sentAt: new Date(),
                        hash: 'f'.repeat(64),
                      },
                    });
                    injected = true;
                    return decision.findMany(args);
                  },
                };
              },
            }),
          )) as never,
        opts as never,
      )) as never);

    const res = await http().get(`/cases/${id}`).expect(200);
    spy.mockRestore();

    expect(injected).toBe(true);
    expect(res.body.chain).toEqual({ valid: true, brokenAtSeq: null });
  });

  it('GET /cases/:id reports removed newest events', async () => {
    const id = await runningCase();
    await prisma.$executeRaw`DELETE FROM "CaseEvent" WHERE "caseId" = ${id}::uuid AND seq = 2`;

    const res = await http().get(`/cases/${id}`).expect(200);

    expect(res.body.chain).toEqual({ valid: false, brokenAtSeq: 1 });
  });

  it('GET /cases lists summaries with the latest QC minimum', async () => {
    const flagged = await runningCase();
    await runQc(flagged, 0.6);
    const passed = await runningCase();
    await runQc(passed, 1.2);
    const created = await transitions.createCase({
      labId: REFERENCE_IDS.lab,
      doctorId: REFERENCE_IDS.doctorLee,
      rxStructured: {},
      rxNotes: '',
      scanSubmittedAt: new Date(),
      toothFdi: 11,
      roi: ROI,
      actor: 'tech',
    });
    const fresh = await prisma.case.update({
      where: { id: created.id },
      data: { thresholdMm: 0.8 },
    });

    const res = await http().get('/cases').expect(200);

    const page = res.body as CasePage;
    expect(page.items).toHaveLength(3);
    const byId = Object.fromEntries(page.items.map((c) => [c.id, c]));
    expect(byId[flagged]).toMatchObject({
      status: CaseStatus.QC_FLAGGED,
      minClearanceMm: 0.6,
      thresholdMm: 1.0,
    });
    expect(byId[passed]).toMatchObject({
      status: CaseStatus.QC_PASSED,
      minClearanceMm: 1.2,
    });
    expect(byId[fresh.id]).toEqual({
      id: fresh.id,
      status: CaseStatus.RECEIVED,
      toothFdi: 11,
      doctorName: 'Dr. A. Lee',
      doctorId: REFERENCE_IDS.doctorLee,
      guaranteeStatus: 'NOT_APPLICABLE',
      minClearanceMm: null,
      thresholdMm: 0.8,
      qcError: null,
      approvalMode: null,
      createdAt: fresh.createdAt.toISOString(),
      updatedAt: fresh.updatedAt.toISOString(),
      shippedAt: null,
      thresholdRangeMm: null,
      synthetic: false,
    });
  });

  it('retry returns 409 when no qcError', async () => {
    const id = await runningCase();

    await http().post(`/cases/${id}/qc/retry`).expect(409);

    expect(
      await boss.boss.findJobs(QUEUES.qcClearance, { data: { caseId: id } }),
    ).toHaveLength(1);
  });

  it('retry returns 202, clears qcError and enqueues a job when qcError is set', async () => {
    const id = await runningCase();
    await prisma.case.update({
      where: { id },
      data: { qcError: 'engine timeout' },
    });

    await http().post(`/cases/${id}/qc/retry`).expect(202);

    const c = await prisma.case.findUniqueOrThrow({ where: { id } });
    expect(c.qcError).toBeNull();
    expect(c.status).toBe(CaseStatus.QC_RUNNING);
    expect(
      await boss.boss.findJobs(QUEUES.qcClearance, { data: { caseId: id } }),
    ).toHaveLength(2);
  });

  it('GET /cases/unknown returns 404', async () => {
    await http().get('/cases/00000000-0000-4000-8000-000000000000').expect(404);
    await http()
      .post('/cases/00000000-0000-4000-8000-000000000000/qc/retry')
      .expect(404);
  });

  it('a malformed case id returns 400', async () => {
    await http().get('/cases/unknown').expect(400);
    await http().post('/cases/unknown/qc/retry').expect(400);
  });

  describe('GET /cases paging', () => {
    const T0 = Date.parse('2026-03-04T09:00:00.000Z');

    /**
     * Inserts cases straight into the table, the first one oldest. Each gets
     * its own creation time one minute apart unless `at` pins them all.
     */
    async function listedCases(
      statuses: CaseStatus[],
      at?: Date,
    ): Promise<string[]> {
      const ids: string[] = [];
      for (const [i, status] of statuses.entries()) {
        const createdAt = at ?? new Date(T0 + i * 60_000);
        const c = await prisma.case.create({
          data: {
            status,
            labId: REFERENCE_IDS.lab,
            doctorId: REFERENCE_IDS.doctorLee,
            toothFdi: 36,
            roi: ROI,
            rxStructured: {},
            rxNotes: '',
            scanSubmittedAt: createdAt,
            ingestedAt: createdAt,
            createdAt,
          },
        });
        ids.push(c.id);
      }
      return ids;
    }

    const received = (n: number) =>
      Array.from({ length: n }, () => CaseStatus.RECEIVED);

    const list = async (query: string) =>
      (await http().get(`/cases${query}`).expect(200)).body as CasePage;

    const idsOf = (page: CasePage) => page.items.map((c) => c.id);

    it('gives the newest 20 cases of every case by default', async () => {
      const ids = await listedCases(received(23));

      const page = await list('');

      expect(page).toMatchObject({
        total: 23,
        page: 1,
        pageSize: 20,
        reviewTotal: 0,
      });
      expect(idsOf(page)).toEqual(ids.slice(3).reverse());
    });

    it('gives an empty first page when there are no cases', async () => {
      expect(await list('')).toEqual({
        items: [],
        total: 0,
        page: 1,
        pageSize: 20,
        reviewTotal: 0,
      });
    });

    it('splits the list into pages, newest first, the last one partial', async () => {
      const [a, b, c, d, e] = await listedCases(received(5));

      expect(idsOf(await list('?pageSize=2'))).toEqual([e, d]);
      expect(idsOf(await list('?page=2&pageSize=2'))).toEqual([c, b]);
      const last = await list('?page=3&pageSize=2');
      expect(idsOf(last)).toEqual([a]);
      expect(last).toMatchObject({ total: 5, page: 3, pageSize: 2 });
    });

    it('takes 1 and 100 as page sizes', async () => {
      const ids = await listedCases(received(3));

      expect(idsOf(await list('?pageSize=1'))).toEqual([ids[2]]);
      expect(idsOf(await list('?pageSize=100'))).toEqual(ids.toReversed());
    });

    it('lists each case on exactly one page when cases share a creation time', async () => {
      const ids = await listedCases(
        received(7),
        new Date('2026-03-04T09:00:00.000Z'),
      );

      const seen: string[] = [];
      for (const n of [1, 2, 3, 4]) {
        seen.push(...idsOf(await list(`?page=${n}&pageSize=2`)));
      }

      expect(seen).toHaveLength(7);
      expect(seen.toSorted()).toEqual(ids.toSorted());
      // The same order on every request, by id among equal times.
      expect(seen).toEqual(ids.toSorted().toReversed());
    });

    it('gives an empty page past the end, with the total', async () => {
      await listedCases(received(5));

      expect(await list('?page=4&pageSize=2')).toEqual({
        items: [],
        total: 5,
        page: 4,
        pageSize: 2,
        reviewTotal: 0,
      });
    });

    it('lists only the cases that need review in the review view', async () => {
      const [pending, , rx, , followUp] = await listedCases([
        CaseStatus.PENDING_REVIEW,
        CaseStatus.QC_PASSED,
        CaseStatus.RX_REVIEW,
        CaseStatus.AWAITING_DECISION,
        CaseStatus.FOLLOW_UP,
        CaseStatus.ON_HOLD,
      ]);

      const review = await list('?view=review');

      expect(idsOf(review)).toEqual([followUp, rx, pending]);
      expect(review).toMatchObject({ total: 3, reviewTotal: 3 });
      const page2 = await list('?view=review&page=2&pageSize=2');
      expect(idsOf(page2)).toEqual([pending]);
      expect(page2).toMatchObject({ total: 3, reviewTotal: 3 });
    });

    it('counts the cases that need review on every view and page', async () => {
      await listedCases([
        CaseStatus.PENDING_REVIEW,
        CaseStatus.QC_PASSED,
        CaseStatus.RX_REVIEW,
        CaseStatus.READY_FOR_DESIGN,
      ]);

      expect(await list('?view=all')).toMatchObject({
        total: 4,
        reviewTotal: 2,
      });
      expect(await list('?page=2&pageSize=2')).toMatchObject({
        total: 4,
        reviewTotal: 2,
      });
      expect(await list('?page=9&view=review')).toMatchObject({
        items: [],
        total: 2,
        reviewTotal: 2,
      });
    });

    it('lists only the cases in the status asked for, newest first', async () => {
      const [held1, , held2] = await listedCases([
        CaseStatus.ON_HOLD,
        CaseStatus.PENDING_REVIEW,
        CaseStatus.ON_HOLD,
        CaseStatus.QC_PASSED,
      ]);

      expect(await list('?status=ON_HOLD')).toMatchObject({
        total: 2,
        reviewTotal: 1,
      });
      expect(idsOf(await list('?status=ON_HOLD'))).toEqual([held2, held1]);
      const page2 = await list('?status=ON_HOLD&page=2&pageSize=1');
      expect(idsOf(page2)).toEqual([held1]);
      expect(page2.total).toBe(2);
    });

    it('combines a status with the review view', async () => {
      const [, followUp] = await listedCases([
        CaseStatus.PENDING_REVIEW,
        CaseStatus.FOLLOW_UP,
        CaseStatus.ON_HOLD,
        CaseStatus.FOLLOW_UP,
      ]);

      const both = await list('?view=review&status=FOLLOW_UP&pageSize=1');
      expect(both).toMatchObject({ total: 2, reviewTotal: 3 });
      expect(
        idsOf(await list('?view=review&status=FOLLOW_UP&page=2&pageSize=1')),
      ).toEqual([followUp]);
      // On hold never needs review, so asking for both finds nothing.
      expect(await list('?view=review&status=ON_HOLD')).toMatchObject({
        items: [],
        total: 0,
        reviewTotal: 3,
      });
    });

    const SHIPPED_OR_LATER = new Set<CaseStatus>([
      CaseStatus.SHIPPED,
      CaseStatus.REMAKE_REVIEW,
      CaseStatus.REMAKE_IN_PROGRESS,
    ]);

    /** Cases whose shipped ones get the given ship times (minutes after T0). */
    async function shippedCases(
      statuses: CaseStatus[],
      shippedMinutes: number[],
    ): Promise<string[]> {
      const ids = await listedCases(statuses);
      for (const [i, id] of ids.entries()) {
        if (!SHIPPED_OR_LATER.has(statuses[i])) continue;
        await prisma.case.update({
          where: { id },
          data: { shippedAt: new Date(T0 + shippedMinutes[i] * 60_000) },
        });
      }
      return ids;
    }

    it('the default view is open and leaves out shipped and remade cases', async () => {
      const [received1, , ready, , review] = await listedCases([
        CaseStatus.RECEIVED,
        CaseStatus.SHIPPED,
        CaseStatus.READY_FOR_DESIGN,
        CaseStatus.REMAKE_IN_PROGRESS,
        CaseStatus.PENDING_REVIEW,
      ]);

      const open = await list('');
      expect(idsOf(open)).toEqual([review, ready, received1]);
      expect(open).toMatchObject({ total: 3, reviewTotal: 1 });
      expect(await list('?view=open')).toEqual(open);
    });

    it('open keeps a case in REMAKE_REVIEW', async () => {
      const [remake] = await listedCases([
        CaseStatus.REMAKE_REVIEW,
        CaseStatus.SHIPPED,
      ]);

      const open = await list('?view=open');
      expect(idsOf(open)).toEqual([remake]);
      expect(open).toMatchObject({ total: 1, reviewTotal: 1 });
    });

    it('shipped view is newest shipped first, then by id', async () => {
      // Created a, b, c, d; shipped c first, then a and d at the same time.
      const [a, b, c, d] = await shippedCases(
        [
          CaseStatus.SHIPPED,
          CaseStatus.REMAKE_IN_PROGRESS,
          CaseStatus.SHIPPED,
          CaseStatus.SHIPPED,
        ],
        [100, 50, 10, 100],
      );
      await listedCases([CaseStatus.READY_FOR_DESIGN]);

      const shipped = await list('?view=shipped');
      const [first, second] = [a, d].toSorted().toReversed();
      expect(idsOf(shipped)).toEqual([first, second, c]);
      expect(shipped.total).toBe(3);
      expect(idsOf(shipped)).not.toContain(b);
    });

    it('all still lists every case', async () => {
      const ids = await listedCases([
        CaseStatus.RECEIVED,
        CaseStatus.SHIPPED,
        CaseStatus.REMAKE_REVIEW,
        CaseStatus.REMAKE_IN_PROGRESS,
      ]);

      const all = await list('?view=all');
      expect(idsOf(all)).toEqual(ids.toReversed());
      expect(all.total).toBe(4);
    });

    it('status narrows the shipped view to nothing for ON_HOLD', async () => {
      await shippedCases([CaseStatus.SHIPPED], [5]);
      await listedCases([CaseStatus.ON_HOLD]);

      expect(await list('?view=shipped&status=ON_HOLD')).toMatchObject({
        items: [],
        total: 0,
      });
      expect((await list('?view=shipped&status=SHIPPED')).total).toBe(1);
    });

    it('pages and totals add up in each view', async () => {
      const statuses = [
        CaseStatus.RECEIVED,
        CaseStatus.SHIPPED,
        CaseStatus.PENDING_REVIEW,
        CaseStatus.SHIPPED,
        CaseStatus.REMAKE_IN_PROGRESS,
        CaseStatus.FOLLOW_UP,
        CaseStatus.SHIPPED,
      ];
      await shippedCases(
        statuses,
        statuses.map((_, i) => 10 + i),
      );

      const expected = { open: 3, review: 2, shipped: 3, all: 7 };
      for (const [view, total] of Object.entries(expected)) {
        const seen: string[] = [];
        for (const n of [1, 2, 3, 4]) {
          const page = await list(`?view=${view}&page=${n}&pageSize=2`);
          expect(page).toMatchObject({ total, reviewTotal: 2 });
          seen.push(...idsOf(page));
        }
        expect(seen).toHaveLength(total);
        expect(new Set(seen).size).toBe(total);
      }
    });

    it('unknown view is 400', async () => {
      await http().get('/cases?view=closed').expect(400);
      await http().get('/cases?view=auto').expect(400);
    });

    it.each([
      ['page=0', 'page'],
      ['page=-1', 'page'],
      ['page=1.5', 'page'],
      ['page=abc', 'page'],
      ['page=', 'page'],
      ['page=1e2', 'page'],
      ['page=99999999999999999999', 'page'],
      ['page=1&page=2', 'page'],
      ['pageSize=0', 'pageSize'],
      ['pageSize=101', 'pageSize'],
      ['pageSize=2.5', 'pageSize'],
      ['pageSize=ten', 'pageSize'],
      ['view=auto', 'view'],
      ['view=REVIEW', 'view'],
      ['view=', 'view'],
      ['status=on_hold', 'status'],
      ['status=PAUSED', 'status'],
      ['status=', 'status'],
      ['status=ON_HOLD&status=ON_HOLD', 'status'],
    ])('refuses %s with 400 naming %s', async (query, param) => {
      const res = await http().get(`/cases?${query}`).expect(400);

      expect(res.body).toMatchObject({
        statusCode: 400,
        error: 'Bad Request',
      });
      expect(res.body.message).toMatch(new RegExp(`^${param} must be`));
    });
  });
});
