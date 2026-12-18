import type { components } from '@firstfit/contracts/engine';
import { verifyChain } from '../src/cases/case-hash.js';
import { CaseTransitionsService } from '../src/cases/case-transitions.service.js';
import { CaseFileKind, CaseStatus } from '../src/generated/prisma/enums.js';
import {
  REFERENCE_IDS,
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import type { EngineClient } from '../src/qc/engine.client.js';
import type { QcQueue } from '../src/qc/qc.queue.js';
import { QcWorker } from '../src/qc/qc.worker.js';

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
    const engine = { clearance } as unknown as EngineClient;
    // handle() never touches the queue; it is only used to register with pg-boss.
    worker = new QcWorker(prisma, transitions, engine, {} as QcQueue);
  });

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
    await transitions.transition(c.id, CaseStatus.QC_RUNNING, 'system', {});
    return c.id;
  }

  const load = (id: string) =>
    prisma.case.findUniqueOrThrow({
      where: { id },
      include: { findings: true, files: true, events: true },
    });

  it('flags when min below threshold', async () => {
    const id = await runningCase();
    clearance.mockResolvedValue(engineResponse(0.62));

    await expect(worker.handle(id)).resolves.toBe('flagged');

    expect(clearance).toHaveBeenCalledWith({
      prep_key: `cases/${id}/prep.stl`,
      opposing_key: `cases/${id}/opposing.stl`,
      roi: ROI,
    });
    const c = await load(id);
    expect(c.status).toBe(CaseStatus.QC_FLAGGED);
    expect(c.findings).toHaveLength(1);
    expect(c.findings[0]).toMatchObject({
      type: 'CLEARANCE',
      measuredMm: 0.62,
      thresholdMm: 1.0,
      severity: 'MEDIUM',
      location: { point: [12, 0.5, 8] },
    });
    const heatmaps = c.files.filter((f) => f.kind === CaseFileKind.HEATMAP);
    expect(heatmaps).toHaveLength(1);
    expect(heatmaps[0].storageKey).toBe(`qc/${'a'.repeat(64)}.glb`);
    const last = c.events.sort((a, b) => b.seq - a.seq)[0];
    expect(last).toMatchObject({
      fromStatus: CaseStatus.QC_RUNNING,
      toStatus: CaseStatus.QC_FLAGGED,
      payload: {
        input_hash: 'a'.repeat(64),
        min_clearance_mm: 0.62,
        threshold_mm: 1.0,
        engine_elapsed_ms: 42,
        warnings: [],
      },
    });
    expect(verifyChain(c.events).valid).toBe(true);
  });

  it('rates a finding HIGH when min is below half the threshold', async () => {
    const id = await runningCase();
    clearance.mockResolvedValue(engineResponse(0.3));

    await expect(worker.handle(id)).resolves.toBe('flagged');

    const c = await load(id);
    expect(c.findings[0]).toMatchObject({ measuredMm: 0.3, severity: 'HIGH' });
  });

  it('uses the case threshold when one is set', async () => {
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
      data: { thresholdMm: 0.5 },
    });
    await prisma.caseFile.createMany({
      data: [
        { caseId: c.id, kind: 'PREP_ARCH', storageKey: 'p', sha256: 'x' },
        { caseId: c.id, kind: 'OPPOSING_ARCH', storageKey: 'o', sha256: 'y' },
      ],
    });
    await transitions.transition(c.id, CaseStatus.QC_RUNNING, 'system', {});
    clearance.mockResolvedValue(engineResponse(0.62));

    await expect(worker.handle(c.id)).resolves.toBe('passed');
  });

  it('passes when min at or above threshold', async () => {
    const id = await runningCase();
    clearance.mockResolvedValue(engineResponse(1.2));

    await expect(worker.handle(id)).resolves.toBe('passed');

    const c = await load(id);
    expect(c.status).toBe(CaseStatus.QC_PASSED);
    expect(c.findings).toHaveLength(0);
    expect(c.files.filter((f) => f.kind === CaseFileKind.HEATMAP)).toHaveLength(
      1,
    );
  });

  it('passes when min equals the threshold exactly', async () => {
    const id = await runningCase();
    clearance.mockResolvedValue(engineResponse(1.0));

    await expect(worker.handle(id)).resolves.toBe('passed');
  });

  it('second delivery is skipped', async () => {
    const id = await runningCase();
    clearance.mockResolvedValue(engineResponse(0.62));
    const before = (await load(id)).events.length;

    await expect(worker.handle(id)).resolves.toBe('flagged');
    await expect(worker.handle(id)).resolves.toBe('skipped');

    const c = await load(id);
    expect(c.events).toHaveLength(before + 1);
    expect(c.findings).toHaveLength(1);
    expect(clearance).toHaveBeenCalledTimes(1);
  });

  it('concurrent duplicate deliveries record one result', async () => {
    const id = await runningCase();
    clearance.mockResolvedValue(engineResponse(0.62));
    const before = (await load(id)).events.length;

    const results = await Promise.all([worker.handle(id), worker.handle(id)]);

    expect(results.sort()).toEqual(['flagged', 'skipped']);
    const c = await load(id);
    expect(c.events).toHaveLength(before + 1);
    expect(c.findings).toHaveLength(1);
    expect(c.files.filter((f) => f.kind === CaseFileKind.HEATMAP)).toHaveLength(
      1,
    );
    expect(verifyChain(c.events).valid).toBe(true);
  });

  it('final failure records qcError', async () => {
    const id = await runningCase();

    await worker.onFinalFailure(id, 'engine timeout');

    const c = await load(id);
    expect(c.qcError).toBe('engine timeout');
    expect(c.status).toBe(CaseStatus.QC_RUNNING);
  });

  it('final failure leaves an already flagged case without qcError', async () => {
    const id = await runningCase();
    clearance.mockResolvedValue(engineResponse(0.62));
    await worker.handle(id);
    expect((await load(id)).status).toBe(CaseStatus.QC_FLAGGED);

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
      const id = await runningCase();
      clearance.mockRejectedValue(new Error('engine timeout'));

      await expect(
        worker.processJob({
          data: { caseId: id },
          retryCount: 1,
          retryLimit: 2,
        }),
      ).rejects.toThrow('engine timeout');

      expect((await load(id)).qcError).toBeNull();
    });

    it('records qcError on the last attempt, then rethrows', async () => {
      const id = await runningCase();
      clearance.mockRejectedValue(new Error('engine timeout'));

      await expect(
        worker.processJob({
          data: { caseId: id },
          retryCount: 2,
          retryLimit: 2,
        }),
      ).rejects.toThrow('engine timeout');

      const c = await load(id);
      expect(c.qcError).toBe('engine timeout');
      expect(c.status).toBe(CaseStatus.QC_RUNNING);
    });

    it('returns the handle result on success', async () => {
      const id = await runningCase();
      clearance.mockResolvedValue(engineResponse(1.2));

      await expect(
        worker.processJob({
          data: { caseId: id },
          retryCount: 0,
          retryLimit: 2,
        }),
      ).resolves.toBe('passed');
    });
  });
});
