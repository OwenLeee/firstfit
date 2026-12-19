import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { verifyChain } from '../src/cases/case-hash.js';
import { LiveEvents } from '../src/events/live-events.service.js';
import { BossService } from '../src/jobs/boss.service.js';
import {
  CaseStatus,
  FieldSource,
  GuaranteeStatus,
  Material,
  QcFindingType,
} from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { DECISION_ROUTER } from '../src/qc/decision-router.js';
import { DraftWorker } from '../src/decisions/draft.worker.js';
import { QcWorker } from '../src/qc/qc.worker.js';
import { Sweeper } from '../src/qc/sweeper.js';
import {
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import {
  ALREADY_CONFIRMED,
  NOTHING_TO_CONFIRM,
} from '../src/rx/confirm-reasons.js';
import { RxWorker } from '../src/rx/rx.worker.js';
import {
  clearanceResponse,
  conflictRx,
  harness,
  noShadeRx,
  type Harness,
  resultEvents,
  startedCase,
  storylineRx,
} from './rx-fixtures.js';

// The HTTP layer runs on the real AppModule against the test database. The job
// workers and sweeper are replaced, so no job is consumed while the app is up;
// cases are brought to RX_REVIEW by calling the handlers with a stubbed engine.
describe('RxController (integration)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let h: Harness;
  const route = vi.fn();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(QcWorker)
      .useValue({})
      .overrideProvider(RxWorker)
      .useValue({})
      .overrideProvider(Sweeper)
      .useValue({})
      .overrideProvider(DECISION_ROUTER)
      .useValue({ route })
      .overrideProvider(DraftWorker)
      .useValue({})
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetCaseData(prisma);
    await seedReferenceData(prisma);
    route.mockReset().mockResolvedValue('review');
    h = harness(prisma);
  });

  const http = () => request(app.getHttpServer());
  const load = (id: string) =>
    prisma.case.findUniqueOrThrow({
      where: { id },
      include: { rxExtraction: true },
    });

  /** A zirconia / lithium disilicate conflict measured at `minMm`. */
  async function decidedConflict(minMm: number) {
    const c = await startedCase(prisma, h, {
      rxStructured: { material: 'zirconia' },
      rxNotes: '#36 emax crown, A2',
    });
    h.rxExtract.mockResolvedValue(conflictRx());
    h.clearance.mockResolvedValue(clearanceResponse(minMm));
    await h.rxWorker.handle(c.id);
    await h.qcWorker.handle(c.id, c.qcRunId);
    return c;
  }

  const confirm = (id: string, material: string) =>
    http()
      .post(`/cases/${id}/rx/confirm`)
      .send({ material, confirmedBy: 'J. Park' });
  const confirmShade = (id: string, shade: string) =>
    http()
      .post(`/cases/${id}/rx/confirm`)
      .send({ shade, confirmedBy: 'J. Park' });

  it("confirm in RX_REVIEW flags with the confirmed material's threshold", async () => {
    const { id, qcRunId } = await decidedConflict(1.2);
    expect((await load(id)).status).toBe(CaseStatus.RX_REVIEW);

    const res = await confirm(id, Material.LITHIUM_DISILICATE).expect(200);

    expect(res.body).toEqual({
      status: CaseStatus.QC_FLAGGED,
      material: Material.LITHIUM_DISILICATE,
      thresholdMm: 1.5,
    });
    const c = await load(id);
    expect(c).toMatchObject({
      status: CaseStatus.QC_FLAGGED,
      material: Material.LITHIUM_DISILICATE,
      materialSource: FieldSource.TECHNICIAN,
      thresholdMm: 1.5,
      guaranteeStatus: GuaranteeStatus.NOT_APPLICABLE,
    });
    expect(c.rxExtraction?.confirmedBy).toBe('J. Park');
    expect(c.rxExtraction?.confirmedAt).not.toBeNull();
    const clearance = await prisma.qcFinding.findMany({
      where: { qcRunId, type: QcFindingType.CLEARANCE },
    });
    expect(clearance).toHaveLength(1);
    expect(clearance[0]).toMatchObject({ measuredMm: 1.2, thresholdMm: 1.5 });
    const last = await prisma.caseEvent.findFirstOrThrow({
      where: { caseId: id },
      orderBy: { seq: 'desc' },
    });
    expect(last).toMatchObject({
      fromStatus: CaseStatus.RX_REVIEW,
      toStatus: CaseStatus.QC_FLAGGED,
      actor: 'J. Park',
      payload: {
        material: Material.LITHIUM_DISILICATE,
        confirmed_by: 'J. Park',
        threshold_mm: 1.5,
        min_clearance_mm: 1.2,
      },
    });
    expect(route).toHaveBeenCalledWith(id);
  });

  it('confirm that passes sets ELIGIBLE', async () => {
    const { id, qcRunId } = await decidedConflict(1.2);

    await confirm(id, Material.ZIRCONIA).expect(200);

    expect(await load(id)).toMatchObject({
      status: CaseStatus.QC_PASSED,
      material: Material.ZIRCONIA,
      materialSource: FieldSource.TECHNICIAN,
      thresholdMm: 1.0,
      guaranteeStatus: GuaranteeStatus.ELIGIBLE,
    });
    expect(
      await prisma.qcFinding.count({
        where: { qcRunId, type: QcFindingType.CLEARANCE },
      }),
    ).toBe(0);
    expect(route).not.toHaveBeenCalled();
  });

  it('confirm outside RX_REVIEW is 409', async () => {
    const flagged = await decidedConflict(0.6);
    expect((await load(flagged.id)).status).toBe(CaseStatus.QC_FLAGGED);
    const running = await startedCase(prisma, h);
    const clearance = clearanceResponse(0.6);
    h.clearance.mockResolvedValue(clearance);
    await h.qcWorker.handle(running.id, running.qcRunId);
    expect((await load(running.id)).status).toBe(CaseStatus.QC_RUNNING);

    await confirm(flagged.id, Material.ZIRCONIA).expect(409);
    await confirm(running.id, Material.ZIRCONIA).expect(409);

    expect(await load(flagged.id)).toMatchObject({
      material: null,
      materialSource: null,
    });
    expect(await load(running.id)).toMatchObject({
      status: CaseStatus.QC_RUNNING,
      material: null,
    });
    expect(await resultEvents(prisma, running.id)).toHaveLength(0);
  });

  it('a second confirm is 409', async () => {
    const { id } = await decidedConflict(1.2);

    await confirm(id, Material.ZIRCONIA).expect(200);
    await confirm(id, Material.LITHIUM_DISILICATE).expect(409);

    expect((await load(id)).material).toBe(Material.ZIRCONIA);
  });

  describe('on a passed case whose guarantee waits on the Rx', () => {
    /** Zirconia read from the notes, no shade anywhere, passed at 1.2 mm. */
    async function pendingRx() {
      const c = await startedCase(prisma, h);
      h.rxExtract.mockResolvedValue(noShadeRx());
      h.clearance.mockResolvedValue(clearanceResponse(1.2));
      await h.rxWorker.handle(c.id);
      await h.qcWorker.handle(c.id, c.qcRunId);
      const before = await load(c.id);
      expect(before).toMatchObject({
        status: CaseStatus.QC_PASSED,
        guaranteeStatus: GuaranteeStatus.PENDING_RX,
      });
      return before;
    }
    const eventsOf = (caseId: string) =>
      prisma.caseEvent.findMany({ where: { caseId }, orderBy: { seq: 'asc' } });

    it('settles the Rx and makes the case ELIGIBLE without a status change', async () => {
      const before = await pendingRx();
      const sent = vi.spyOn(app.get(BossService), 'send');
      const eventCount = (await eventsOf(before.id)).length;

      // Only the shade is in question: the confirm gives the shade alone.
      const res = await confirmShade(before.id, 'A2').expect(200);

      expect(res.body).toEqual({
        status: CaseStatus.QC_PASSED,
        material: Material.ZIRCONIA,
        thresholdMm: 1.0,
      });
      const c = await load(before.id);
      expect(c).toMatchObject({
        status: CaseStatus.QC_PASSED,
        guaranteeStatus: GuaranteeStatus.ELIGIBLE,
        material: Material.ZIRCONIA,
        materialSource: FieldSource.LLM,
        thresholdMm: 1.0,
        qcDoneAt: before.qcDoneAt,
        notifiedAt: before.notifiedAt,
        decidedAt: before.decidedAt,
        scanSubmittedAt: before.scanSubmittedAt,
        ingestedAt: before.ingestedAt,
      });
      expect(c.rxExtraction?.confirmedBy).toBe('J. Park');
      expect(c.rxExtraction?.confirmedAt).not.toBeNull();
      const log = await eventsOf(before.id);
      expect(log).toHaveLength(eventCount + 1);
      expect(log.at(-1)).toMatchObject({
        fromStatus: CaseStatus.QC_PASSED,
        toStatus: CaseStatus.QC_PASSED,
        actor: 'J. Park',
        payload: {
          kind: 'rx_confirmed',
          fields: { shade: 'A2' },
          guarantee: GuaranteeStatus.ELIGIBLE,
        },
      });
      expect(Object.keys(log.at(-1)!.payload as object).sort()).toEqual([
        'fields',
        'guarantee',
        'kind',
      ]);
      expect(verifyChain(log)).toEqual({ valid: true, brokenAtSeq: null });
      expect(sent).not.toHaveBeenCalled();
      expect(route).not.toHaveBeenCalled();
    });

    it('publishes the live update after the confirm has committed', async () => {
      const before = await pendingRx();
      const seen: Promise<unknown>[] = [];
      const sub = app
        .get(LiveEvents)
        .stream()
        .subscribe((e) => {
          if (e.type === 'ping') return;
          // Read on another connection the moment the update goes out.
          seen.push(
            prisma.case
              .findUniqueOrThrow({ where: { id: before.id } })
              .then((c) => ({ data: e.data, guarantee: c.guaranteeStatus })),
          );
        });
      try {
        await confirmShade(before.id, 'A2').expect(200);
      } finally {
        sub.unsubscribe();
      }

      expect(await Promise.all(seen)).toEqual([
        {
          data: { caseId: before.id, status: CaseStatus.QC_PASSED },
          guarantee: GuaranteeStatus.ELIGIBLE,
        },
      ]);
    });

    it('a second confirm on the now ELIGIBLE case is 409 and appends nothing', async () => {
      const before = await pendingRx();
      await confirmShade(before.id, 'A2').expect(200);
      const log = await eventsOf(before.id);

      const res = await confirmShade(before.id, 'A3').expect(409);

      expect(res.body.message).toBe(ALREADY_CONFIRMED);
      expect(await eventsOf(before.id)).toEqual(log);
      expect((await load(before.id)).rxExtraction?.confirmedFields).toEqual({
        shade: 'A2',
      });
    });

    it('a passed case that was already ELIGIBLE is 409', async () => {
      const c = await startedCase(prisma, h);
      h.rxExtract.mockResolvedValue(noShadeRx());
      h.clearance.mockResolvedValue(clearanceResponse(1.2));
      await h.rxWorker.handle(c.id);
      await h.qcWorker.handle(c.id, c.qcRunId);
      await prisma.case.update({
        where: { id: c.id },
        data: { guaranteeStatus: GuaranteeStatus.ELIGIBLE },
      });
      const log = await eventsOf(c.id);

      const res = await confirmShade(c.id, 'A2').expect(409);

      // The shade question is open, so the status is the reason.
      expect(res.body.message).toBe(
        "This case is QC passed, so its prescription can't be confirmed now.",
      );
      expect(await eventsOf(c.id)).toEqual(log);
      expect((await load(c.id)).rxExtraction?.confirmedBy).toBeNull();
    });

    it('a material the measured clearance would not pass is 409', async () => {
      const before = await pendingRx();
      // The engine leaves a material in question unresolved, so a passed case
      // has none; one stored with it still may not take a failing material.
      const rx = noShadeRx();
      rx.merge.issues.push({
        type: 'rx_low_confidence',
        field: 'material',
        detail: "material 'zirconia' read from notes with confidence 0.70",
      });
      await prisma.rxExtraction.update({
        where: { caseId: before.id },
        data: { response: rx },
      });
      const log = await eventsOf(before.id);

      const res = await http()
        .post(`/cases/${before.id}/rx/confirm`)
        .send({
          material: Material.LITHIUM_DISILICATE,
          shade: 'A2',
          confirmedBy: 'J. Park',
        })
        .expect(409);

      expect(res.body.message).toBe(
        "The scan doesn't meet the minimum for lithium disilicate (e.max), so this passed case can't take that material. Check the material with the dentist.",
      );
      expect(await eventsOf(before.id)).toEqual(log);
      expect(await load(before.id)).toMatchObject({
        guaranteeStatus: GuaranteeStatus.PENDING_RX,
        material: Material.ZIRCONIA,
        thresholdMm: 1.0,
        rxExtraction: { confirmedBy: null },
      });
    });
  });

  describe('refusal reasons', () => {
    it('a passed case with no material question is NOTHING_TO_CONFIRM', async () => {
      const c = await startedCase(prisma, h);
      h.rxExtract.mockResolvedValue(storylineRx());
      h.clearance.mockResolvedValue(clearanceResponse(1.2));
      await h.rxWorker.handle(c.id);
      await h.qcWorker.handle(c.id, c.qcRunId);
      const before = await load(c.id);
      expect(before).toMatchObject({
        status: CaseStatus.QC_PASSED,
        guaranteeStatus: GuaranteeStatus.ELIGIBLE,
      });

      const res = await confirm(c.id, Material.ZIRCONIA).expect(409);

      expect(res.body.message).toBe(NOTHING_TO_CONFIRM);
      expect(await load(c.id)).toEqual(before);
    });

    it('a passed case confirmed in RX_REVIEW is ALREADY_CONFIRMED', async () => {
      const { id } = await decidedConflict(1.2);
      await confirm(id, Material.ZIRCONIA).expect(200);
      expect((await load(id)).status).toBe(CaseStatus.QC_PASSED);

      const res = await confirm(id, Material.ZIRCONIA).expect(409);

      expect(res.body.message).toBe(ALREADY_CONFIRMED);
    });

    it('an open material question in QC_RUNNING gets the status reason', async () => {
      const c = await startedCase(prisma, h, {
        rxStructured: { material: 'zirconia' },
        rxNotes: '#36 emax crown, A2',
      });
      h.rxExtract.mockResolvedValue(conflictRx());
      await h.rxWorker.handle(c.id);
      const before = await load(c.id);
      expect(before.status).toBe(CaseStatus.QC_RUNNING);
      expect(before.rxExtraction).not.toBeNull();

      const res = await confirm(c.id, Material.ZIRCONIA).expect(409);

      expect(res.body.message).toBe(
        "This case is QC running, so its prescription can't be confirmed now.",
      );
      expect(await load(c.id)).toEqual(before);
    });
  });

  it('confirm validates its body and the case id', async () => {
    const { id } = await decidedConflict(1.2);

    await confirm(id, 'unobtainium').expect(400);
    await http()
      .post(`/cases/${id}/rx/confirm`)
      .send({ material: Material.ZIRCONIA })
      .expect(400);
    await confirm('00000000-0000-4000-8000-000000000000', Material.PFM).expect(
      404,
    );
    await confirm('nope', Material.PFM).expect(400);
    await http()
      .post(`/cases/${id}/rx/confirm`)
      .send({ material: Material.ZIRCONIA, confirmedBy: 'x'.repeat(101) })
      .expect(400);
    expect((await load(id)).status).toBe(CaseStatus.RX_REVIEW);
  });
});
