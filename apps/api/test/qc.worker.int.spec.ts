import type { components } from '@firstfit/contracts/engine';
import { verifyChain } from '../src/cases/case-hash.js';
import { CaseTransitionsService } from '../src/cases/case-transitions.service.js';
import { CasesService } from '../src/cases/cases.service.js';
import {
  CaseFileKind,
  CaseStatus,
  FieldSource,
  GuaranteeStatus,
  Material,
} from '../src/generated/prisma/enums.js';
import type { BossService } from '../src/jobs/boss.service.js';
import { QUEUES } from '../src/jobs/queues.js';
import {
  REFERENCE_IDS,
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { engineError } from '../src/qc/engine-error.js';
import type { EngineClient } from '../src/qc/engine.client.js';
import type { DecisionRouter } from '../src/qc/decision-router.js';
import { QcDecider } from '../src/qc/qc-decider.service.js';
import { QcQueue } from '../src/qc/qc.queue.js';
import { QC_FAILED_ERROR, QcWorker } from '../src/qc/qc.worker.js';
import { StorageService } from '../src/storage/storage.service.js';

/** Leaves flagged cases where they are (these tests stop at QC_FLAGGED). */
const noRouter: DecisionRouter = {
  route: () => Promise.resolve('skipped'),
  sendDraftJob: () => Promise.resolve(null),
};

type ClearanceResponse = components['schemas']['ClearanceResponse'];

const ROI = {
  center: [12, 0, 0] as [number, number, number],
  radius_mm: 4.2,
};

function engineResponse(minMm: number): ClearanceResponse {
  return {
    input_hash: 'a'.repeat(64),
    min_clearance_mm: minMm,
    min_point: [12, 0.5, 8],
    roi_vertex_count: 321,
    heatmap_key: `qc/${'a'.repeat(64)}.glb`,
    elapsed_ms: 42,
    cached: false,
    warnings: [],
  };
}

describe('QcWorker (integration)', () => {
  let prisma: PrismaService;
  let transitions: CaseTransitionsService;
  let decider: QcDecider;
  let send: ReturnType<typeof vi.fn>;
  let queue: QcQueue;
  let clearance: ReturnType<typeof vi.fn>;
  let worker: QcWorker;

  beforeAll(() => {
    prisma = new PrismaService();
    transitions = new CaseTransitionsService(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetCaseData(prisma);
    await seedReferenceData(prisma);
    clearance = vi.fn();
    send = vi.fn().mockResolvedValue('job-id');
    // Jobs are captured, not run: each test calls handle() itself.
    const boss = { send } as unknown as BossService;
    queue = new QcQueue(prisma, transitions, boss);
    decider = new QcDecider(transitions, noRouter);
    worker = new QcWorker(
      prisma,
      { clearance } as unknown as EngineClient,
      decider,
      boss,
      transitions,
    );
  });

  /** A technician-set material, so QC decides on clearance alone. */
  async function newCase(material: Material = Material.ZIRCONIA) {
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
      data: { material, materialSource: FieldSource.TECHNICIAN },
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
    return c.id;
  }

  /** A case started through QcQueue.start, with its QC run. */
  async function runningCase(material?: Material) {
    const id = await newCase(material);
    const { qcRunId } = await queue.start(id);
    return { id, qcRunId };
  }

  const load = (id: string) =>
    prisma.case.findUniqueOrThrow({
      where: { id },
      include: { findings: true, files: true, events: true, qcRuns: true },
    });
  const lastEvent = async (id: string) =>
    (await load(id)).events.sort((a, b) => b.seq - a.seq)[0];

  it('start creates attempt 1 from the arches and sends its job', async () => {
    const { id, qcRunId } = await runningCase();

    const c = await load(id);
    expect(c.status).toBe(CaseStatus.QC_RUNNING);
    expect(c.qcRuns).toHaveLength(1);
    const file = (kind: CaseFileKind) => c.files.find((f) => f.kind === kind);
    expect(c.qcRuns[0]).toMatchObject({
      id: qcRunId,
      attempt: 1,
      prepFileId: file(CaseFileKind.PREP_ARCH)?.id,
      opposingFileId: file(CaseFileKind.OPPOSING_ARCH)?.id,
      clearanceDoneAt: null,
    });
    expect(send).toHaveBeenCalledWith(QUEUES.qcClearance, {
      caseId: id,
      qcRunId,
    });
  });

  it('flags when min below threshold', async () => {
    const { id, qcRunId } = await runningCase();
    clearance.mockResolvedValue(engineResponse(0.62));

    await expect(worker.handle(id, qcRunId)).resolves.toBe('recorded');

    expect(clearance).toHaveBeenCalledWith({
      prep_key: `cases/${id}/prep.stl`,
      opposing_key: `cases/${id}/opposing.stl`,
      roi: ROI,
    });
    const c = await load(id);
    expect(c.status).toBe(CaseStatus.QC_FLAGGED);
    expect(c.thresholdMm).toBe(1.0);
    expect(c.qcDoneAt).not.toBeNull();
    expect(c.guaranteeStatus).toBe(GuaranteeStatus.NOT_APPLICABLE);
    expect(c.findings).toHaveLength(1);
    expect(c.findings[0]).toMatchObject({
      qcRunId,
      type: 'CLEARANCE',
      measuredMm: 0.62,
      thresholdMm: 1.0,
      severity: 'MEDIUM',
      location: { point: [12, 0.5, 8] },
    });
    const heatmaps = c.files.filter((f) => f.kind === CaseFileKind.HEATMAP);
    expect(heatmaps).toHaveLength(1);
    expect(heatmaps[0].storageKey).toBe(`qc/${'a'.repeat(64)}.glb`);
    expect(c.qcRuns[0]).toMatchObject({
      minClearanceMm: 0.62,
      minPoint: [12, 0.5, 8],
      inputHash: 'a'.repeat(64),
      heatmapFileId: heatmaps[0].id,
      engineElapsedMs: 42,
      warnings: [],
    });
    expect(c.qcRuns[0].clearanceDoneAt).not.toBeNull();
    expect(await lastEvent(id)).toMatchObject({
      fromStatus: CaseStatus.QC_RUNNING,
      toStatus: CaseStatus.QC_FLAGGED,
      payload: {
        qc_run_id: qcRunId,
        attempt: 1,
        input_hash: 'a'.repeat(64),
        min_clearance_mm: 0.62,
        min_point: [12, 0.5, 8],
        threshold_mm: 1.0,
        material: Material.ZIRCONIA,
        engine_elapsed_ms: 42,
        warnings: [],
      },
    });
    expect(verifyChain(c.events).valid).toBe(true);
  });

  it('rates a finding HIGH when min is below half the threshold', async () => {
    const { id, qcRunId } = await runningCase();
    clearance.mockResolvedValue(engineResponse(0.3));

    await worker.handle(id, qcRunId);

    const c = await load(id);
    expect(c.findings[0]).toMatchObject({ measuredMm: 0.3, severity: 'HIGH' });
  });

  it("uses the lab's threshold for the case material", async () => {
    const { id, qcRunId } = await runningCase(Material.LITHIUM_DISILICATE);
    clearance.mockResolvedValue(engineResponse(1.2));

    await worker.handle(id, qcRunId);

    const c = await load(id);
    expect(c.status).toBe(CaseStatus.QC_FLAGGED);
    expect(c.thresholdMm).toBe(1.5);
  });

  it('uses the fallback threshold when the material has no lab threshold', async () => {
    const { id, qcRunId } = await runningCase(Material.OTHER);
    clearance.mockResolvedValue(engineResponse(0.9));

    await worker.handle(id, qcRunId);

    const c = await load(id);
    expect(c.status).toBe(CaseStatus.QC_FLAGGED);
    expect(c.thresholdMm).toBe(1.0);
  });

  it('passes when min at or above threshold', async () => {
    const { id, qcRunId } = await runningCase();
    clearance.mockResolvedValue(engineResponse(1.2));

    await expect(worker.handle(id, qcRunId)).resolves.toBe('recorded');

    const c = await load(id);
    expect(c.status).toBe(CaseStatus.QC_PASSED);
    expect(c.guaranteeStatus).toBe(GuaranteeStatus.ELIGIBLE);
    expect(c.findings).toHaveLength(0);
    expect(c.files.filter((f) => f.kind === CaseFileKind.HEATMAP)).toHaveLength(
      1,
    );
  });

  it('passes when min equals the threshold exactly', async () => {
    const { id, qcRunId } = await runningCase();
    clearance.mockResolvedValue(engineResponse(1.0));

    await worker.handle(id, qcRunId);

    expect((await load(id)).status).toBe(CaseStatus.QC_PASSED);
  });

  it('passed run stores minPoint and shows a pin', async () => {
    const { id, qcRunId } = await runningCase();
    clearance.mockResolvedValue(engineResponse(1.2));
    await worker.handle(id, qcRunId);

    const detail = await new CasesService(
      prisma,
      new StorageService(),
      queue,
    ).get(id);

    expect(detail.status).toBe(CaseStatus.QC_PASSED);
    expect(detail.minPoint).toEqual([12, 0.5, 8]);
    expect(detail.qcRun).toEqual({
      id: qcRunId,
      attempt: 1,
      minClearanceMm: 1.2,
    });
    expect(detail.findings).toEqual([]);
  });

  it('second delivery is skipped', async () => {
    const { id, qcRunId } = await runningCase();
    clearance.mockResolvedValue(engineResponse(0.62));
    const before = (await load(id)).events.length;

    await expect(worker.handle(id, qcRunId)).resolves.toBe('recorded');
    await expect(worker.handle(id, qcRunId)).resolves.toBe('skipped');

    const c = await load(id);
    expect(c.events).toHaveLength(before + 1);
    expect(c.findings).toHaveLength(1);
    expect(clearance).toHaveBeenCalledTimes(1);
  });

  it('concurrent duplicate deliveries record one result', async () => {
    const { id, qcRunId } = await runningCase();
    clearance.mockResolvedValue(engineResponse(0.62));
    const before = (await load(id)).events.length;

    await Promise.all([worker.handle(id, qcRunId), worker.handle(id, qcRunId)]);

    const c = await load(id);
    expect(c.status).toBe(CaseStatus.QC_FLAGGED);
    expect(c.events).toHaveLength(before + 1);
    expect(c.findings).toHaveLength(1);
    expect(c.files.filter((f) => f.kind === CaseFileKind.HEATMAP)).toHaveLength(
      1,
    );
    expect(verifyChain(c.events).valid).toBe(true);
  });

  it('retry after a failed decide still decides', async () => {
    const { id, qcRunId } = await runningCase();
    clearance.mockResolvedValue(engineResponse(0.62));
    const decide = vi
      .spyOn(decider, 'decide')
      .mockRejectedValueOnce(new Error('db hiccup'));

    await expect(worker.handle(id, qcRunId)).rejects.toThrow('db hiccup');
    const saved = await load(id);
    expect(saved.status).toBe(CaseStatus.QC_RUNNING);
    expect(saved.qcRuns[0].clearanceDoneAt).not.toBeNull();

    await expect(worker.handle(id, qcRunId)).resolves.toBe('recorded');

    expect(clearance).toHaveBeenCalledTimes(1);
    expect(decide).toHaveBeenCalledTimes(2);
    const c = await load(id);
    expect(c.status).toBe(CaseStatus.QC_FLAGGED);
    expect(
      c.events.filter((e) => e.toStatus === CaseStatus.QC_FLAGGED),
    ).toHaveLength(1);
    expect(c.findings).toHaveLength(1);
  });

  /** Flagged -> awaiting decision -> on hold, so a rescan may start QC again. */
  async function putOnHold(id: string) {
    await transitions.transition(
      id,
      CaseStatus.AWAITING_DECISION,
      'system',
      {},
    );
    await transitions.transition(id, CaseStatus.ON_HOLD, 'dentist', {});
  }

  it('rescan measures the newest prep file', async () => {
    const { id, qcRunId } = await runningCase();
    clearance.mockResolvedValue(engineResponse(0.62));
    await worker.handle(id, qcRunId);
    await putOnHold(id);
    await prisma.caseFile.create({
      data: {
        caseId: id,
        kind: CaseFileKind.PREP_ARCH,
        storageKey: `cases/${id}/rescan/prep.stl`,
        sha256: '3'.repeat(64),
        createdAt: new Date(Date.now() + 1_000),
      },
    });

    const second = await queue.start(id);
    clearance.mockClear();
    clearance.mockResolvedValue(engineResponse(1.2));
    await expect(worker.handle(id, second.qcRunId)).resolves.toBe('recorded');

    expect(clearance).toHaveBeenCalledWith(
      expect.objectContaining({
        prep_key: `cases/${id}/rescan/prep.stl`,
        opposing_key: `cases/${id}/opposing.stl`,
      }),
    );
    const c = await load(id);
    expect(c.status).toBe(CaseStatus.QC_PASSED);
    expect(c.qcRuns.map((r) => r.attempt).sort((a, b) => a - b)).toEqual([
      1, 2,
    ]);
  });

  it('stale run job is skipped', async () => {
    const { id, qcRunId: first } = await runningCase();
    clearance.mockResolvedValue(engineResponse(0.62));
    await worker.handle(id, first);
    await putOnHold(id);
    await queue.start(id);
    clearance.mockClear();
    const before = (await load(id)).events.length;

    await expect(worker.handle(id, first)).resolves.toBe('skipped');

    expect(clearance).not.toHaveBeenCalled();
    expect((await load(id)).events).toHaveLength(before);
  });

  it('final failure records qcError', async () => {
    const { id } = await runningCase();

    await worker.onFinalFailure(id, 'engine timeout');

    const c = await load(id);
    expect(c.qcError).toBe('engine timeout');
    expect(c.status).toBe(CaseStatus.QC_RUNNING);
  });

  it('final failure leaves an already flagged case without qcError', async () => {
    const { id, qcRunId } = await runningCase();
    clearance.mockResolvedValue(engineResponse(0.62));
    await worker.handle(id, qcRunId);

    await worker.onFinalFailure(id, 'late failure');

    expect((await load(id)).qcError).toBeNull();
  });

  it('final failure on a deleted case does not throw', async () => {
    await expect(
      worker.onFinalFailure('00000000-0000-4000-8000-000000000000', 'gone'),
    ).resolves.toBeUndefined();
  });

  describe('processJob (pg-boss handler body)', () => {
    it('rethrows without recording qcError while retries remain', async () => {
      const { id, qcRunId } = await runningCase();
      clearance.mockRejectedValue(new Error('engine timeout'));

      await expect(
        worker.processJob({
          data: { caseId: id, qcRunId },
          retryCount: 1,
          retryLimit: 2,
        }),
      ).rejects.toThrow('engine timeout');

      expect((await load(id)).qcError).toBeNull();
    });

    it('records qcError on the last attempt, then rethrows', async () => {
      const { id, qcRunId } = await runningCase();
      // The message of a non-engine error is never stored: it may carry
      // query values or internal hosts.
      clearance.mockRejectedValue(new Error('timeout secret-marker-7f3a'));

      await expect(
        worker.processJob({
          data: { caseId: id, qcRunId },
          retryCount: 2,
          retryLimit: 2,
        }),
      ).rejects.toThrow('secret-marker-7f3a');

      const c = await load(id);
      expect(c.qcError).toBe(QC_FAILED_ERROR);
      expect(c.status).toBe(CaseStatus.QC_RUNNING);
    });

    it('records qcError on the first attempt of an engine 4xx and does not retry', async () => {
      const { id, qcRunId } = await runningCase();
      clearance.mockRejectedValue(
        engineError('/v1/clearance', 422, {
          detail: [
            { type: 'value_error', loc: ['body', 'roi'], msg: 'empty ROI' },
          ],
        }),
      );

      await expect(
        worker.processJob({
          data: { caseId: id, qcRunId },
          retryCount: 0,
          retryLimit: 2,
        }),
      ).resolves.toBe('failed');

      expect(clearance).toHaveBeenCalledTimes(1);
      const c = await load(id);
      expect(c.qcError).toContain('HTTP 422');
      expect(c.status).toBe(CaseStatus.QC_RUNNING);
    });

    it.each([
      ['an engine 503', () => engineError('/v1/clearance', 503, undefined)],
      ['a network error', () => new TypeError('fetch failed')],
    ])('retries %s as before', async (_label, error) => {
      const { id, qcRunId } = await runningCase();
      clearance.mockRejectedValue(error());

      await expect(
        worker.processJob({
          data: { caseId: id, qcRunId },
          retryCount: 0,
          retryLimit: 2,
        }),
      ).rejects.toThrow();

      expect((await load(id)).qcError).toBeNull();
    });

    it('returns the handle result on success', async () => {
      const { id, qcRunId } = await runningCase();
      clearance.mockResolvedValue(engineResponse(1.2));

      await expect(
        worker.processJob({
          data: { caseId: id, qcRunId },
          retryCount: 0,
          retryLimit: 2,
        }),
      ).resolves.toBe('recorded');
    });
  });
});
