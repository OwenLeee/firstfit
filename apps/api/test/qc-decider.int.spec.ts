import { Logger } from '@nestjs/common';
import { verifyChain } from '../src/cases/case-hash.js';
import {
  CaseStatus,
  FieldSource,
  GuaranteeStatus,
  Material,
  QcFindingType,
  RxExtractionStatus,
  Severity,
} from '../src/generated/prisma/enums.js';
import { QUEUES } from '../src/jobs/queues.js';
import { engineError } from '../src/qc/engine-error.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import {
  clearanceResponse,
  CONFLICT_DETAIL,
  conflictRx,
  harness,
  noShadeRx,
  type Harness,
  putOnHold,
  resultEvents,
  startedCase,
  STORYLINE_NOTES,
  storylineRx,
} from './rx-fixtures.js';

// Clearance (qc.clearance) and Rx extraction (rx.extract) run as two jobs that
// may finish in either order or at once; QcDecider joins them under the case
// lock. Handlers are called directly; the engine and router are stubs.
describe('QcDecider joining Rx and clearance (integration)', () => {
  let prisma: PrismaService;
  let h: Harness;

  beforeAll(() => {
    prisma = new PrismaService();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  let logError: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    await resetCaseData(prisma);
    await seedReferenceData(prisma);
    h = harness(prisma);
    // Expected errors and warnings (router down, engine unreachable) are
    // asserted where they matter, not printed.
    logError = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const load = (id: string) =>
    prisma.case.findUniqueOrThrow({
      where: { id },
      include: { findings: true, events: true, rxExtraction: true },
    });
  const findingsOf = (qcRunId: string) =>
    prisma.qcFinding.findMany({ where: { qcRunId } });
  const rxJobsSent = () =>
    h.send.mock.calls.filter(([queue]) => queue === QUEUES.rxExtract);

  /** A case whose Rx is the conflict response, started and waiting on both jobs. */
  const conflictCase = () =>
    startedCase(prisma, h, {
      rxStructured: { material: 'zirconia' },
      rxNotes: '#36 emax crown, A2',
    });

  it('start sends the clearance and Rx jobs', async () => {
    const { id, qcRunId } = await startedCase(prisma, h);

    expect(h.send).toHaveBeenCalledWith(QUEUES.qcClearance, {
      caseId: id,
      qcRunId,
    });
    expect(h.send).toHaveBeenCalledWith(QUEUES.rxExtract, { caseId: id });
  });

  it('start sends no Rx job when a technician set the material', async () => {
    await startedCase(prisma, h, { material: Material.ZIRCONIA });

    expect(rxJobsSent()).toHaveLength(0);
  });

  describe('order A: clearance first', () => {
    it('waits for Rx when clearance finishes first', async () => {
      const { id, qcRunId } = await startedCase(prisma, h);
      h.clearance.mockResolvedValue(clearanceResponse(0.6));

      await expect(h.qcWorker.handle(id, qcRunId)).resolves.toBe('recorded');

      const c = await load(id);
      expect(c.status).toBe(CaseStatus.QC_RUNNING);
      expect(await resultEvents(prisma, id)).toHaveLength(0);
      await expect(h.decider.decide(id)).resolves.toBe('waiting');
    });

    it('decides when Rx arrives', async () => {
      const { id, qcRunId } = await startedCase(prisma, h);
      h.clearance.mockResolvedValue(clearanceResponse(0.6));
      h.rxExtract.mockResolvedValue(storylineRx());
      await h.qcWorker.handle(id, qcRunId);

      await expect(h.rxWorker.handle(id)).resolves.toBe('recorded');

      const c = await load(id);
      expect(c.status).toBe(CaseStatus.QC_FLAGGED);
      expect(await resultEvents(prisma, id)).toHaveLength(1);
      expect(verifyChain(c.events).valid).toBe(true);
    });
  });

  describe('order B: Rx first', () => {
    it('waits for clearance when Rx finishes first', async () => {
      const { id } = await startedCase(prisma, h);
      h.rxExtract.mockResolvedValue(storylineRx());

      await expect(h.rxWorker.handle(id)).resolves.toBe('recorded');

      const c = await load(id);
      expect(c.status).toBe(CaseStatus.QC_RUNNING);
      expect(c.rxExtraction).not.toBeNull();
      expect(await resultEvents(prisma, id)).toHaveLength(0);
    });

    it('decides when clearance arrives', async () => {
      const { id, qcRunId } = await startedCase(prisma, h);
      h.rxExtract.mockResolvedValue(storylineRx());
      h.clearance.mockResolvedValue(clearanceResponse(0.6));
      await h.rxWorker.handle(id);

      await expect(h.qcWorker.handle(id, qcRunId)).resolves.toBe('recorded');

      const c = await load(id);
      expect(c.status).toBe(CaseStatus.QC_FLAGGED);
      expect(await resultEvents(prisma, id)).toHaveLength(1);
      expect(verifyChain(c.events).valid).toBe(true);
    });
  });

  it('simultaneous Rx and clearance produce one transition', async () => {
    h.clearance.mockResolvedValue(clearanceResponse(0.6));
    h.rxExtract.mockResolvedValue(storylineRx());
    // Several cases, so both finishing orders and true overlap get exercised.
    for (let i = 0; i < 5; i++) {
      const { id, qcRunId } = await startedCase(prisma, h);

      await Promise.all([
        h.qcWorker.handle(id, qcRunId),
        h.rxWorker.handle(id),
      ]);

      const c = await load(id);
      expect(c.status).toBe(CaseStatus.QC_FLAGGED);
      const results = await resultEvents(prisma, id);
      expect(results).toHaveLength(1);
      expect(results[0].toStatus).toBe(CaseStatus.QC_FLAGGED);
      expect(
        c.findings.filter((f) => f.type === QcFindingType.CLEARANCE),
      ).toHaveLength(1);
      expect(c.findings).toHaveLength(1);
      expect(verifyChain(c.events).valid).toBe(true);
    }
  });

  it('rx retry after a failed decide still decides', async () => {
    const { id, qcRunId } = await startedCase(prisma, h);
    h.clearance.mockResolvedValue(clearanceResponse(0.6));
    h.rxExtract.mockResolvedValue(storylineRx());
    await h.qcWorker.handle(id, qcRunId);
    const decide = vi
      .spyOn(h.decider, 'decide')
      .mockRejectedValueOnce(new Error('db hiccup'));

    await expect(h.rxWorker.handle(id)).rejects.toThrow('db hiccup');
    const saved = await load(id);
    expect(saved.status).toBe(CaseStatus.QC_RUNNING);
    expect(saved.rxExtraction).not.toBeNull();

    await expect(h.rxWorker.handle(id)).resolves.toBe('recorded');

    expect(h.rxExtract).toHaveBeenCalledTimes(1);
    expect(decide).toHaveBeenCalledTimes(2);
    expect((await load(id)).status).toBe(CaseStatus.QC_FLAGGED);
    expect(await resultEvents(prisma, id)).toHaveLength(1);
  });

  it('duplicate rx delivery stores one extraction', async () => {
    const { id, qcRunId } = await startedCase(prisma, h);
    h.rxExtract.mockResolvedValue(storylineRx());

    await Promise.all([h.rxWorker.handle(id), h.rxWorker.handle(id)]);

    expect(await prisma.rxExtraction.count({ where: { caseId: id } })).toBe(1);
    h.clearance.mockResolvedValue(clearanceResponse(0.6));
    await h.qcWorker.handle(id, qcRunId);
    expect(await resultEvents(prisma, id)).toHaveLength(1);
  });

  it('router failure leaves the case QC_FLAGGED and the job succeeds', async () => {
    const { id, qcRunId } = await startedCase(prisma, h);
    h.rxExtract.mockResolvedValue(storylineRx());
    h.clearance.mockResolvedValue(clearanceResponse(0.6));
    h.route.mockRejectedValue(new Error('router down'));
    await h.rxWorker.handle(id);

    await expect(
      h.qcWorker.processJob({
        data: { caseId: id, qcRunId },
        retryCount: 0,
        retryLimit: 2,
      }),
    ).resolves.toBe('recorded');

    expect(h.route).toHaveBeenCalledWith(id);
    expect(logError).toHaveBeenCalledWith(
      expect.stringContaining(`routing flagged case ${id} failed`),
    );
    const c = await load(id);
    expect(c.status).toBe(CaseStatus.QC_FLAGGED);
    expect(c.qcError).toBeNull();
  });

  it('routes a flagged case once, and never a passed one', async () => {
    h.rxExtract.mockResolvedValue(storylineRx());
    const flagged = await startedCase(prisma, h);
    h.clearance.mockResolvedValue(clearanceResponse(0.6));
    await h.rxWorker.handle(flagged.id);
    await h.qcWorker.handle(flagged.id, flagged.qcRunId);
    const passed = await startedCase(prisma, h);
    h.clearance.mockResolvedValue(clearanceResponse(1.2));
    await h.rxWorker.handle(passed.id);
    await h.qcWorker.handle(passed.id, passed.qcRunId);

    expect(h.route).toHaveBeenCalledTimes(1);
    expect(h.route).toHaveBeenCalledWith(flagged.id);
  });

  it('storyline fcz: zirconia from notes flags at 1.0', async () => {
    const { id, qcRunId } = await startedCase(prisma, h);
    h.rxExtract.mockResolvedValue(storylineRx());
    h.clearance.mockResolvedValue(clearanceResponse(0.6004));

    await h.rxWorker.handle(id);
    await h.qcWorker.handle(id, qcRunId);

    expect(h.rxExtract).toHaveBeenCalledWith({
      structured: {},
      notes: STORYLINE_NOTES,
      case_tooth_fdi: 36,
    });
    const c = await load(id);
    expect(c).toMatchObject({
      status: CaseStatus.QC_FLAGGED,
      thresholdMm: 1.0,
      material: Material.ZIRCONIA,
      materialSource: FieldSource.LLM,
    });
    expect(c.rxExtraction).toMatchObject({
      status: RxExtractionStatus.DONE,
      mode: 'mock',
      model: 'mock',
      latencyMs: 0,
      response: storylineRx(),
    });
    const findings = await findingsOf(qcRunId);
    expect(findings.map((f) => f.type)).toEqual([QcFindingType.CLEARANCE]);
    expect(findings[0]).toMatchObject({
      measuredMm: 0.6004,
      thresholdMm: 1.0,
      severity: Severity.MEDIUM,
    });
    const [result] = await resultEvents(prisma, id);
    expect(result.payload).toMatchObject({
      qc_run_id: qcRunId,
      threshold_mm: 1.0,
      material: Material.ZIRCONIA,
    });
  });

  it('structured material resolves as STRUCTURED', async () => {
    const { id, qcRunId } = await startedCase(prisma, h);
    const rx = storylineRx();
    rx.merge.material = {
      value: 'zirconia',
      source: 'structured',
      evidence_span: null,
      confidence: null,
    };
    h.rxExtract.mockResolvedValue(rx);
    h.clearance.mockResolvedValue(clearanceResponse(1.2));

    await h.rxWorker.handle(id);
    await h.qcWorker.handle(id, qcRunId);

    expect(await load(id)).toMatchObject({
      status: CaseStatus.QC_PASSED,
      material: Material.ZIRCONIA,
      materialSource: FieldSource.STRUCTURED,
      guaranteeStatus: GuaranteeStatus.ELIGIBLE,
    });
  });

  it('a pass with open Rx issues holds the guarantee as PENDING_RX', async () => {
    const { id, qcRunId } = await startedCase(prisma, h);
    h.rxExtract.mockResolvedValue(noShadeRx());
    h.clearance.mockResolvedValue(clearanceResponse(1.2));

    await h.rxWorker.handle(id);
    await h.qcWorker.handle(id, qcRunId);

    expect(await load(id)).toMatchObject({
      status: CaseStatus.QC_PASSED,
      material: Material.ZIRCONIA,
      guaranteeStatus: GuaranteeStatus.PENDING_RX,
    });
    expect((await findingsOf(qcRunId)).map((f) => f.type)).toEqual([
      QcFindingType.RX_MISSING,
    ]);
  });

  it('a pass whose Rx a technician already confirmed is ELIGIBLE', async () => {
    const first = await startedCase(prisma, h);
    h.rxExtract.mockResolvedValue(noShadeRx());
    h.clearance.mockResolvedValue(clearanceResponse(0.6));
    await h.rxWorker.handle(first.id);
    await h.qcWorker.handle(first.id, first.qcRunId);
    await prisma.rxExtraction.update({
      where: { caseId: first.id },
      // The confirm gave the shade, the field in question.
      data: {
        confirmedBy: 'J. Park',
        confirmedAt: new Date(),
        confirmedFields: { shade: 'A2' },
      },
    });
    await putOnHold(h, first.id);

    const second = await h.queue.start(first.id);
    h.clearance.mockResolvedValue(clearanceResponse(1.2));
    await h.qcWorker.handle(first.id, second.qcRunId);

    expect(await load(first.id)).toMatchObject({
      status: CaseStatus.QC_PASSED,
      guaranteeStatus: GuaranteeStatus.ELIGIBLE,
    });
  });

  it('conflict below every candidate flags with lowest threshold', async () => {
    const { id, qcRunId } = await conflictCase();
    h.rxExtract.mockResolvedValue(conflictRx());
    h.clearance.mockResolvedValue(clearanceResponse(0.6));

    await h.qcWorker.handle(id, qcRunId);
    await h.rxWorker.handle(id);

    const c = await load(id);
    expect(c).toMatchObject({
      status: CaseStatus.QC_FLAGGED,
      thresholdMm: 1.0,
      material: null,
      materialSource: null,
    });
    const findings = await findingsOf(qcRunId);
    const rx = findings.filter((f) => f.type === QcFindingType.RX_CONFLICT);
    expect(rx).toHaveLength(1);
    expect(rx[0]).toMatchObject({
      severity: Severity.LOW,
      measuredMm: null,
      thresholdMm: null,
      detail: { field: 'material', message: CONFLICT_DETAIL },
    });
    expect(
      findings.filter((f) => f.type === QcFindingType.CLEARANCE),
    ).toHaveLength(1);
    const [result] = await resultEvents(prisma, id);
    expect(result.payload).toMatchObject({
      material: null,
      material_source: null,
      candidate_materials: [Material.ZIRCONIA, Material.LITHIUM_DISILICATE],
      rx_issues: ['rx_conflict:material'],
    });
  });

  it('conflict between thresholds goes to RX_REVIEW', async () => {
    const { id, qcRunId } = await conflictCase();
    h.rxExtract.mockResolvedValue(conflictRx());
    h.clearance.mockResolvedValue(clearanceResponse(1.2));

    await h.rxWorker.handle(id);
    await h.qcWorker.handle(id, qcRunId);

    const c = await load(id);
    expect(c.status).toBe(CaseStatus.RX_REVIEW);
    expect(c.qcDoneAt).not.toBeNull();
    expect(c.thresholdMm).toBeNull();
    expect(c.guaranteeStatus).toBe(GuaranteeStatus.NOT_APPLICABLE);
    const findings = await findingsOf(qcRunId);
    expect(findings.map((f) => f.type)).toEqual([QcFindingType.RX_CONFLICT]);
    expect(await resultEvents(prisma, id)).toHaveLength(1);
    expect(h.route).not.toHaveBeenCalled();
  });

  it('a rescan that goes to RX_REVIEW clears the earlier threshold', async () => {
    const first = await conflictCase();
    h.rxExtract.mockResolvedValue(conflictRx());
    h.clearance.mockResolvedValue(clearanceResponse(0.6));
    await h.rxWorker.handle(first.id);
    await h.qcWorker.handle(first.id, first.qcRunId);
    expect((await load(first.id)).thresholdMm).toBe(1.0);
    await putOnHold(h, first.id);

    const second = await h.queue.start(first.id);
    h.clearance.mockResolvedValue(clearanceResponse(1.2));
    await h.qcWorker.handle(first.id, second.qcRunId);

    const c = await load(first.id);
    expect(c.status).toBe(CaseStatus.RX_REVIEW);
    expect(c.thresholdMm).toBeNull();
  });

  it('rescan reuses the extraction', async () => {
    const first = await startedCase(prisma, h);
    h.rxExtract.mockResolvedValue(storylineRx());
    h.clearance.mockResolvedValue(clearanceResponse(0.6));
    await h.rxWorker.handle(first.id);
    await h.qcWorker.handle(first.id, first.qcRunId);
    await putOnHold(h, first.id);
    h.send.mockClear();

    const second = await h.queue.start(first.id);
    h.clearance.mockResolvedValue(clearanceResponse(1.2));
    await h.qcWorker.handle(first.id, second.qcRunId);

    expect(rxJobsSent()).toHaveLength(0);
    expect(h.rxExtract).toHaveBeenCalledTimes(1);
    const c = await load(first.id);
    expect(c.status).toBe(CaseStatus.QC_PASSED);
    expect(c.guaranteeStatus).toBe(GuaranteeStatus.ELIGIBLE);
    expect(await findingsOf(second.qcRunId)).toEqual([]);
  });

  it('unresolved material shows its Rx findings on run 2 too', async () => {
    const first = await conflictCase();
    h.rxExtract.mockResolvedValue(conflictRx());
    h.clearance.mockResolvedValue(clearanceResponse(0.6));
    await h.rxWorker.handle(first.id);
    await h.qcWorker.handle(first.id, first.qcRunId);
    await putOnHold(h, first.id);

    const second = await h.queue.start(first.id);
    h.clearance.mockResolvedValue(clearanceResponse(0.5));
    await h.qcWorker.handle(first.id, second.qcRunId);

    expect((await load(first.id)).status).toBe(CaseStatus.QC_FLAGGED);
    for (const qcRunId of [first.qcRunId, second.qcRunId]) {
      const findings = await findingsOf(qcRunId);
      expect(
        findings.filter((f) => f.type === QcFindingType.RX_CONFLICT),
      ).toHaveLength(1);
      expect(
        findings.filter((f) => f.type === QcFindingType.CLEARANCE),
      ).toHaveLength(1);
    }
  });

  describe('failed Rx with no structured material goes to RX_REVIEW unless below every threshold', () => {
    /** The final attempt of the Rx job, with the engine unreachable. */
    async function failRx(id: string) {
      h.rxExtract.mockRejectedValue(new Error('engine unreachable'));
      await expect(
        h.rxWorker.processJob({
          data: { caseId: id },
          retryCount: 2,
          retryLimit: 2,
        }),
      ).rejects.toThrow('engine unreachable');
    }

    it('logs the final failure by class only, not its message', async () => {
      const { id } = await startedCase(prisma, h, { rxNotes: '' });
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
      h.rxExtract.mockRejectedValue(new Error('down secret-marker-7f3a'));

      await expect(
        h.rxWorker.processJob({
          data: { caseId: id },
          retryCount: 2,
          retryLimit: 2,
        }),
      ).rejects.toThrow('secret-marker-7f3a');

      const logged = JSON.stringify(warn.mock.calls);
      expect(logged).toContain(`case ${id} failed for good`);
      expect(logged).not.toContain('secret-marker-7f3a');
      expect(JSON.stringify((await load(id)).rxExtraction)).not.toContain(
        'secret-marker-7f3a',
      );
    });

    it('earlier attempts store nothing', async () => {
      const { id } = await startedCase(prisma, h, { rxNotes: '' });
      h.rxExtract.mockRejectedValue(new Error('engine unreachable'));

      await expect(
        h.rxWorker.processJob({
          data: { caseId: id },
          retryCount: 1,
          retryLimit: 2,
        }),
      ).rejects.toThrow('engine unreachable');

      expect((await load(id)).rxExtraction).toBeNull();
    });

    it('an engine 4xx stores the stand-in on the first attempt without a retry', async () => {
      const { id, qcRunId } = await startedCase(prisma, h, { rxNotes: '' });
      h.clearance.mockResolvedValue(clearanceResponse(1.2));
      await h.qcWorker.handle(id, qcRunId);
      h.rxExtract.mockRejectedValue(
        engineError('/v1/rx/extract', 422, {
          detail: [
            {
              type: 'string_too_long',
              loc: ['body', 'notes'],
              msg: 'too long',
            },
          ],
        }),
      );

      await expect(
        h.rxWorker.processJob({
          data: { caseId: id },
          retryCount: 0,
          retryLimit: 2,
        }),
      ).resolves.toBe('failed');

      expect(h.rxExtract).toHaveBeenCalledTimes(1);
      const c = await load(id);
      expect(c.status).toBe(CaseStatus.RX_REVIEW);
      expect(c.rxExtraction?.status).toBe(RxExtractionStatus.FAILED);
      expect(c.rxExtraction?.response).toMatchObject({
        error: 'prescription notes could not be read automatically',
      });
      expect((await findingsOf(qcRunId))[0].detail).toMatchObject({
        message: 'prescription notes could not be read automatically',
      });
      expect(await resultEvents(prisma, id)).toHaveLength(1);
    });

    it('an engine 503 is retried and stores nothing yet', async () => {
      const { id } = await startedCase(prisma, h, { rxNotes: '' });
      h.rxExtract.mockRejectedValue(
        engineError('/v1/rx/extract', 503, undefined),
      );

      await expect(
        h.rxWorker.processJob({
          data: { caseId: id },
          retryCount: 0,
          retryLimit: 2,
        }),
      ).rejects.toThrow('HTTP 503');

      expect((await load(id)).rxExtraction).toBeNull();
    });

    it('goes to RX_REVIEW at 1.2', async () => {
      const { id, qcRunId } = await startedCase(prisma, h, { rxNotes: '' });
      h.clearance.mockResolvedValue(clearanceResponse(1.2));
      await h.qcWorker.handle(id, qcRunId);

      await failRx(id);

      const c = await load(id);
      expect(c.status).toBe(CaseStatus.RX_REVIEW);
      expect(c.rxExtraction).toMatchObject({
        status: RxExtractionStatus.FAILED,
        response: {
          status: 'failed',
          merge: {
            resolved_material: null,
            candidate_materials: [],
            issues: [
              {
                type: 'rx_low_confidence',
                field: 'material',
                detail: 'extraction service unavailable',
              },
            ],
          },
        },
      });
      const findings = await findingsOf(qcRunId);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        type: QcFindingType.RX_LOW_CONFIDENCE,
        severity: Severity.LOW,
        detail: {
          field: 'material',
          message: 'extraction service unavailable',
        },
      });
    });

    it('flags against the lowest lab threshold at 0.6', async () => {
      const { id, qcRunId } = await startedCase(prisma, h, { rxNotes: '' });
      await failRx(id);
      h.clearance.mockResolvedValue(clearanceResponse(0.6));

      await h.qcWorker.handle(id, qcRunId);

      const c = await load(id);
      expect(c.status).toBe(CaseStatus.QC_FLAGGED);
      expect(c.thresholdMm).toBe(1.0);
      expect((await findingsOf(qcRunId)).map((f) => f.type).sort()).toEqual([
        QcFindingType.CLEARANCE,
        QcFindingType.RX_LOW_CONFIDENCE,
      ]);
    });

    it('a final failure after the case left QC_RUNNING stores nothing', async () => {
      const { id, qcRunId } = await startedCase(prisma, h, {
        material: Material.ZIRCONIA,
      });
      h.clearance.mockResolvedValue(clearanceResponse(0.6));
      // The case reaches its result while the extraction call is in flight.
      h.rxExtract.mockImplementation(async () => {
        await h.qcWorker.handle(id, qcRunId);
        throw new Error('engine unreachable');
      });

      await expect(
        h.rxWorker.processJob({
          data: { caseId: id },
          retryCount: 2,
          retryLimit: 2,
        }),
      ).rejects.toThrow('engine unreachable');

      const c = await load(id);
      expect(c.status).toBe(CaseStatus.QC_FLAGGED);
      expect(c.rxExtraction).toBeNull();
    });
  });

  describe('an Rx the engine could not read is extracted again', () => {
    /** The last attempt of the Rx job fails: the stand-in is stored. */
    async function storeStandIn(id: string) {
      h.rxExtract.mockRejectedValueOnce(new Error('engine unreachable'));
      await expect(
        h.rxWorker.processJob({
          data: { caseId: id },
          retryCount: 2,
          retryLimit: 2,
        }),
      ).rejects.toThrow('engine unreachable');
      expect((await load(id)).rxExtraction?.status).toBe(
        RxExtractionStatus.FAILED,
      );
    }

    /** A flagged case on the stand-in, put on hold for a rescan. */
    async function flaggedOnStandIn() {
      const first = await startedCase(prisma, h);
      await storeStandIn(first.id);
      h.clearance.mockResolvedValue(clearanceResponse(0.6));
      await h.qcWorker.handle(first.id, first.qcRunId);
      expect((await load(first.id)).status).toBe(CaseStatus.QC_FLAGGED);
      await putOnHold(h, first.id);
      h.send.mockClear();
      return first;
    }

    it('a rescan sends the Rx job, waits for it and decides once', async () => {
      const first = await flaggedOnStandIn();

      const second = await h.queue.start(first.id);

      expect(rxJobsSent()).toEqual([[QUEUES.rxExtract, { caseId: first.id }]]);
      // The run waits for the new extraction instead of reusing the stand-in.
      h.clearance.mockResolvedValue(clearanceResponse(1.2));
      await expect(h.qcWorker.handle(first.id, second.qcRunId)).resolves.toBe(
        'recorded',
      );
      expect((await load(first.id)).status).toBe(CaseStatus.QC_RUNNING);

      h.rxExtract.mockResolvedValue(storylineRx());
      await Promise.all([
        h.rxWorker.handle(first.id),
        h.qcWorker.handle(first.id, second.qcRunId),
      ]);

      const c = await load(first.id);
      expect(c.rxExtraction?.status).toBe(RxExtractionStatus.DONE);
      expect(c.status).toBe(CaseStatus.QC_PASSED);
      expect(c.guaranteeStatus).toBe(GuaranteeStatus.ELIGIBLE);
      expect(await resultEvents(prisma, first.id)).toHaveLength(2);
      expect(verifyChain(c.events).valid).toBe(true);
    });

    it('a rescan whose extraction fails again keeps the stand-in', async () => {
      const first = await flaggedOnStandIn();
      const second = await h.queue.start(first.id);
      h.clearance.mockResolvedValue(clearanceResponse(1.2));
      await h.qcWorker.handle(first.id, second.qcRunId);

      await storeStandIn(first.id);

      const c = await load(first.id);
      expect(c.status).toBe(CaseStatus.RX_REVIEW);
      expect(c.rxExtraction?.response).toMatchObject({
        error: 'extraction service unavailable',
      });
      expect(await resultEvents(prisma, first.id)).toHaveLength(2);
    });

    it('a rescan keeps a stand-in a technician confirmed', async () => {
      const first = await flaggedOnStandIn();
      await prisma.rxExtraction.update({
        where: { caseId: first.id },
        data: { confirmedBy: 'tech', confirmedAt: new Date() },
      });
      await prisma.case.update({
        where: { id: first.id },
        data: {
          material: Material.ZIRCONIA,
          materialSource: FieldSource.TECHNICIAN,
        },
      });

      await h.queue.start(first.id);

      expect(rxJobsSent()).toHaveLength(0);
      expect((await load(first.id)).rxExtraction).toMatchObject({
        status: RxExtractionStatus.FAILED,
        confirmedBy: 'tech',
      });
    });

    it('resend sends the Rx job again and the new extraction decides', async () => {
      const { id, qcRunId } = await startedCase(prisma, h);
      await storeStandIn(id);
      await prisma.case.update({
        where: { id },
        data: { qcError: 'engine /v1/clearance failed: HTTP 503' },
      });
      h.send.mockClear();

      await h.queue.resend(id);

      expect(rxJobsSent()).toEqual([[QUEUES.rxExtract, { caseId: id }]]);
      h.rxExtract.mockResolvedValue(storylineRx());
      h.clearance.mockResolvedValue(clearanceResponse(0.6));
      await Promise.all([
        h.rxWorker.handle(id),
        h.qcWorker.handle(id, qcRunId),
      ]);
      const c = await load(id);
      expect(c.rxExtraction?.status).toBe(RxExtractionStatus.DONE);
      expect(c.status).toBe(CaseStatus.QC_FLAGGED);
      expect(c.thresholdMm).toBe(1.0);
      expect(await resultEvents(prisma, id)).toHaveLength(1);
    });
  });

  it('a technician material leaves out material issues on later runs', async () => {
    const first = await conflictCase();
    h.rxExtract.mockResolvedValue(conflictRx());
    h.clearance.mockResolvedValue(clearanceResponse(0.6));
    await h.rxWorker.handle(first.id);
    await h.qcWorker.handle(first.id, first.qcRunId);
    await prisma.case.update({
      where: { id: first.id },
      data: {
        material: Material.LITHIUM_DISILICATE,
        materialSource: FieldSource.TECHNICIAN,
      },
    });
    await putOnHold(h, first.id);

    const second = await h.queue.start(first.id);
    h.clearance.mockResolvedValue(clearanceResponse(1.2));
    await h.qcWorker.handle(first.id, second.qcRunId);

    const c = await load(first.id);
    expect(c.status).toBe(CaseStatus.QC_FLAGGED);
    expect(c.thresholdMm).toBe(1.5);
    expect((await findingsOf(second.qcRunId)).map((f) => f.type)).toEqual([
      QcFindingType.CLEARANCE,
    ]);
  });

  it('resend also re-sends a lost Rx job', async () => {
    const { id } = await startedCase(prisma, h);
    await prisma.case.update({
      where: { id },
      data: { qcError: 'QC did not finish; retry' },
    });
    h.send.mockClear();

    await h.queue.resend(id);

    expect(rxJobsSent()).toEqual([[QUEUES.rxExtract, { caseId: id }]]);
  });
});
