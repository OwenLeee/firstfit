import type { components as apiComponents } from '@firstfit/contracts/api';
import type { components } from '@firstfit/contracts/engine';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { verifyChain } from '../src/cases/case-hash.js';
import { DecisionRouterService } from '../src/decisions/decision-router.service.js';
import { DraftWorker } from '../src/decisions/draft.worker.js';
import {
  CaseStatus,
  DecisionStatus,
  FieldSource,
  GuaranteeStatus,
  Material,
  QcFindingType,
} from '../src/generated/prisma/enums.js';
import { IntakeWorker } from '../src/intake/intake.worker.js';
import { BossService } from '../src/jobs/boss.service.js';
import { QUEUES } from '../src/jobs/queues.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { EngineClient } from '../src/qc/engine.client.js';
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
  conflictNoShadeRx,
  harness,
  type Harness,
  lowShadeRx,
  lowToothRx,
  noShadeRx,
  otherToothRx,
  startedCase,
  storylineRx,
} from './rx-fixtures.js';

type CaseDetail = apiComponents['schemas']['CaseDetailDto'];
type DraftRequest = components['schemas']['DraftRequest'];
type DraftResponse = components['schemas']['DraftResponse'];
type DecisionDraft = components['schemas']['DecisionDraft'];
type RxExtractResponse = components['schemas']['RxExtractResponse'];

const DRAFT: DecisionDraft = {
  subject: 'Tooth 36: a quick decision from the lab',
  body: 'On tooth 36 the scan measures 0.60 mm of space above the prep.',
  cited_findings: [],
  options: [
    { key: 'rescan', label: 'Rescan', consequence: 'Date unchanged.' },
    {
      key: 'proceed',
      label: 'Go ahead',
      consequence: 'The clearance guarantee does not apply to tooth 36.',
    },
  ],
};

const draftResponse = (): DraftResponse => ({
  draft: DRAFT,
  guardrail: { passed: true, violations: [] },
  source: 'llm',
  mode: 'mock',
  model: 'mock',
  attempts: 1,
  latency_ms: 3,
  input_tokens: null,
  output_tokens: null,
});

// A confirm gives a value for every Rx field with an open question (material,
// tooth, shade) and settles them all at once. The real app on the test
// database, with a stub engine and a stub pg-boss.
describe('Rx confirm of every open field (integration)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let router: DecisionRouterService;
  let drafts: DraftWorker;
  let h: Harness;
  const send = vi.fn();
  const engine = {
    renderMessage: vi.fn(),
    draftMessage: vi.fn(),
    checkMessage: vi.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(EngineClient)
      .useValue(engine)
      .overrideProvider(BossService)
      .useValue({ send, boss: { work: vi.fn() } })
      .overrideProvider(QcWorker)
      .useValue({})
      .overrideProvider(RxWorker)
      .useValue({})
      .overrideProvider(IntakeWorker)
      .useValue({})
      .overrideProvider(Sweeper)
      .useValue({})
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    prisma = app.get(PrismaService);
    router = app.get(DecisionRouterService);
    drafts = app.get(DraftWorker);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetCaseData(prisma);
    await seedReferenceData(prisma);
    h = harness(prisma);
    send.mockReset().mockResolvedValue('job-id');
    engine.draftMessage.mockReset().mockResolvedValue(draftResponse());
    engine.checkMessage
      .mockReset()
      .mockResolvedValue({ passed: true, violations: [] });
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const http = () => request(app.getHttpServer());
  const load = (id: string) =>
    prisma.case.findUniqueOrThrow({
      where: { id },
      include: {
        rxExtraction: true,
        decisions: true,
        events: { orderBy: { seq: 'asc' } },
      },
    });
  const confirm = (id: string, fields: Record<string, unknown>) =>
    http()
      .post(`/cases/${id}/rx/confirm`)
      .send({ ...fields, confirmedBy: 'J. Park' });
  const detail = async (id: string): Promise<CaseDetail> =>
    (await http().get(`/cases/${id}`).expect(200)).body as CaseDetail;
  const draftJobs = () =>
    send.mock.calls.filter(([queue]) => queue === QUEUES.messageDraft);

  /** Zirconia read from the notes at `minMm` with `rx`'s issues. */
  async function decided(rx: RxExtractResponse, minMm = 1.2) {
    const c = await startedCase(prisma, h);
    h.rxExtract.mockResolvedValue(rx);
    h.clearance.mockResolvedValue(clearanceResponse(minMm));
    await h.rxWorker.handle(c.id);
    await h.qcWorker.handle(c.id, c.qcRunId);
    return c;
  }

  /** A passed case whose guarantee waits on `rx`'s open questions. */
  async function pendingRx(rx: RxExtractResponse) {
    const c = await decided(rx);
    const before = await load(c.id);
    expect(before).toMatchObject({
      status: CaseStatus.QC_PASSED,
      guaranteeStatus: GuaranteeStatus.PENDING_RX,
    });
    return before;
  }

  describe('a passed case whose guarantee waits on the Rx', () => {
    it.each([
      ['a low-confidence tooth', lowToothRx, { toothFdi: 36 }],
      [
        'a tooth that differs from the case tooth',
        otherToothRx,
        { toothFdi: 36 },
      ],
      ['a missing shade', noShadeRx, { shade: 'A2' }],
      ['a low-confidence shade', lowShadeRx, { shade: ' A3 ' }],
    ] as const)(
      'with %s becomes ELIGIBLE on a confirm of that field alone',
      async (_, rx, fields) => {
        const before = await pendingRx(rx());

        const res = await confirm(before.id, fields).expect(200);

        const stored =
          'shade' in fields ? { shade: fields.shade.trim() } : fields;
        expect(res.body).toEqual({
          status: CaseStatus.QC_PASSED,
          material: Material.ZIRCONIA,
          thresholdMm: 1.0,
        });
        const after = await load(before.id);
        expect(after).toMatchObject({
          status: CaseStatus.QC_PASSED,
          guaranteeStatus: GuaranteeStatus.ELIGIBLE,
          // The material was not in question: it stays as the Rx gave it.
          material: Material.ZIRCONIA,
          materialSource: FieldSource.LLM,
          thresholdMm: 1.0,
          toothFdi: 36,
          qcDoneAt: before.qcDoneAt,
          rxExtraction: { confirmedBy: 'J. Park', confirmedFields: stored },
        });
        expect(after.events).toHaveLength(before.events.length + 1);
        expect(after.events.at(-1)).toMatchObject({
          fromStatus: CaseStatus.QC_PASSED,
          toStatus: CaseStatus.QC_PASSED,
          actor: 'J. Park',
        });
        expect(after.events.at(-1)!.payload).toEqual({
          kind: 'rx_confirmed',
          fields: stored,
          guarantee: GuaranteeStatus.ELIGIBLE,
        });
        expect(verifyChain(after.events).valid).toBe(true);
      },
    );

    it('shows the settled issue as what was confirmed', async () => {
      const before = await pendingRx(lowToothRx());
      const open = await detail(before.id);
      expect(open.rx).toMatchObject({
        confirmFields: ['fdi'],
        confirmedFields: null,
        merge: {
          issues: [
            {
              field: 'fdi',
              settled: false,
              text: 'The notes seem to say tooth 36, but not clearly enough to be sure.',
            },
          ],
        },
      });

      await confirm(before.id, { toothFdi: 36 }).expect(200);

      const c = await detail(before.id);
      expect(c.rx).toMatchObject({
        confirmFields: [],
        confirmedFields: { toothFdi: 36 },
        merge: {
          issues: [
            {
              field: 'fdi',
              settled: true,
              text: 'Confirmed: tooth 36 · Technician',
            },
          ],
        },
      });
    });

    it('a confirmed shade reads as confirmed', async () => {
      const before = await pendingRx(noShadeRx());
      await confirm(before.id, { shade: 'A2' }).expect(200);

      const c = await detail(before.id);
      expect(c.rx!.merge.issues).toMatchObject([
        { settled: true, text: 'Confirmed: shade A2 · Technician' },
      ]);
    });

    it('settles one field at a time; ELIGIBLE only once the last open question is settled', async () => {
      const rx = lowToothRx();
      rx.merge.issues.push({
        type: 'rx_missing',
        field: 'shade',
        detail: 'shade not found',
      });
      const before = await pendingRx(rx);

      const tooth = await confirm(before.id, { toothFdi: 36 }).expect(200);

      expect(tooth.body.status).toBe(CaseStatus.QC_PASSED);
      const partly = await load(before.id);
      expect(partly).toMatchObject({
        guaranteeStatus: GuaranteeStatus.PENDING_RX,
        rxExtraction: { confirmedFields: { toothFdi: 36 } },
      });
      // The payload lists exactly what this confirm settled.
      expect(partly.events.at(-1)!.payload).toEqual({
        kind: 'rx_confirmed',
        fields: { toothFdi: 36 },
      });
      expect((await detail(before.id)).rx!.confirmFields).toEqual(['shade']);

      await confirm(before.id, { shade: 'A2' }).expect(200);

      const after = await load(before.id);
      expect(after).toMatchObject({
        guaranteeStatus: GuaranteeStatus.ELIGIBLE,
        rxExtraction: { confirmedFields: { toothFdi: 36, shade: 'A2' } },
      });
      expect(after.events.at(-1)!.payload).toEqual({
        kind: 'rx_confirmed',
        fields: { shade: 'A2' },
        guarantee: GuaranteeStatus.ELIGIBLE,
      });
      expect(after.events).toHaveLength(before.events.length + 2);
      expect(verifyChain(after.events).valid).toBe(true);
    });

    it('after a partial confirm, a status that takes no confirm is the reason while questions stay open', async () => {
      const rx = lowToothRx();
      rx.merge.issues.push({
        type: 'rx_missing',
        field: 'shade',
        detail: 'shade not found',
      });
      const before = await pendingRx(rx);
      await confirm(before.id, { toothFdi: 36 }).expect(200);
      // The case moved on with the shade still in question.
      await prisma.case.update({
        where: { id: before.id },
        data: { status: CaseStatus.SHIPPED },
      });
      const moved = await load(before.id);

      const res = await confirm(before.id, { shade: 'A2' }).expect(409);

      expect(res.body.message).toBe(
        "This case is shipped, so its prescription can't be confirmed now.",
      );
      expect(await load(before.id)).toEqual(moved);
    });

    it('once ready for design, settling the last open question is recorded only; the guarantee stays PENDING_RX', async () => {
      const rx = lowToothRx();
      rx.merge.issues.push({
        type: 'rx_missing',
        field: 'shade',
        detail: 'shade not found',
      });
      const passed = await pendingRx(rx);
      await confirm(passed.id, { toothFdi: 36 }).expect(200);
      await h.transitions.transition(
        passed.id,
        CaseStatus.READY_FOR_DESIGN,
        'system',
        {},
      );
      const before = await load(passed.id);
      expect(before.guaranteeStatus).toBe(GuaranteeStatus.PENDING_RX);

      const res = await confirm(passed.id, { shade: 'A2' }).expect(200);

      expect(res.body).toEqual({
        status: CaseStatus.READY_FOR_DESIGN,
        material: Material.ZIRCONIA,
        thresholdMm: 1.0,
      });
      const after = await load(passed.id);
      expect(after).toMatchObject({
        status: CaseStatus.READY_FOR_DESIGN,
        guaranteeStatus: GuaranteeStatus.PENDING_RX,
        thresholdMm: before.thresholdMm,
        qcDoneAt: before.qcDoneAt,
        rxExtraction: { confirmedFields: { toothFdi: 36, shade: 'A2' } },
      });
      expect(after.events).toHaveLength(before.events.length + 1);
      expect(after.events.at(-1)).toMatchObject({
        fromStatus: CaseStatus.READY_FOR_DESIGN,
        toStatus: CaseStatus.READY_FOR_DESIGN,
      });
      expect(after.events.at(-1)!.payload).toEqual({
        kind: 'rx_confirmed',
        fields: { shade: 'A2' },
      });
      expect(verifyChain(after.events).valid).toBe(true);
      expect(send).not.toHaveBeenCalled();
    });

    it('a confirm giving no field is 400 and changes nothing', async () => {
      const rx = lowToothRx();
      rx.merge.issues.push({
        type: 'rx_missing',
        field: 'shade',
        detail: 'shade not found',
      });
      const before = await pendingRx(rx);

      const res = await confirm(before.id, {}).expect(400);

      expect(res.body.message).toBe(
        'The confirm must give at least one of the tooth and the shade: the prescription has an open question about each.',
      );
      expect(await load(before.id)).toEqual(before);
    });

    it('a field settled by an earlier confirm is 400 the second time', async () => {
      const rx = lowToothRx();
      rx.merge.issues.push({
        type: 'rx_missing',
        field: 'shade',
        detail: 'shade not found',
      });
      const before = await pendingRx(rx);
      await confirm(before.id, { toothFdi: 36 }).expect(200);
      const partly = await load(before.id);

      const res = await confirm(before.id, { toothFdi: 36 }).expect(400);

      expect(res.body.message).toBe(
        "The prescription has no open question about the tooth, so the confirm can't give one.",
      );
      expect(await load(before.id)).toEqual(partly);
    });

    it('a value for a field with no open question is 400 and changes nothing', async () => {
      const before = await pendingRx(noShadeRx());

      const res = await confirm(before.id, {
        shade: 'A2',
        material: Material.ZIRCONIA,
      }).expect(400);

      expect(res.body.message).toBe(
        "The prescription has no open question about the material, so the confirm can't give one.",
      );
      expect(await load(before.id)).toEqual(before);
      const tooth = await confirm(before.id, {
        shade: 'A2',
        toothFdi: 36,
      }).expect(400);
      expect(tooth.body.message).toBe(
        "The prescription has no open question about the tooth, so the confirm can't give one.",
      );
    });

    it('a tooth other than the scanned tooth is 400 and changes nothing', async () => {
      const before = await pendingRx(otherToothRx());

      const res = await confirm(before.id, { toothFdi: 46 }).expect(400);

      expect(res.body.message).toBe(
        "The scan is of tooth 36, so the prescription can't be confirmed for tooth 46. Check the tooth with the dentist.",
      );
      expect(await load(before.id)).toEqual(before);
    });

    it.each([
      [{ toothFdi: 19 }, 'toothFdi'],
      [{ toothFdi: 36.5 }, 'toothFdi'],
      [{ toothFdi: '36' }, 'toothFdi'],
      [{ shade: '' }, 'shade'],
      [{ shade: '   ' }, 'shade'],
      [{ shade: 'A'.repeat(17) }, 'shade'],
      [{ shade: 2 }, 'shade'],
      [{ material: 'unobtainium' }, 'material'],
    ])('%o is 400 and changes nothing', async (fields, key) => {
      const before = await pendingRx(lowToothRx());

      const res = await confirm(before.id, fields).expect(400);

      expect(res.body.message).toMatch(new RegExp(`^${key} `));
      expect(await load(before.id)).toEqual(before);
    });

    it('a second confirm is 409 ALREADY_CONFIRMED and appends nothing', async () => {
      const before = await pendingRx(noShadeRx());
      await confirm(before.id, { shade: 'A2' }).expect(200);
      const after = await load(before.id);

      const res = await confirm(before.id, { shade: 'A3' }).expect(409);

      expect(res.body.message).toBe(ALREADY_CONFIRMED);
      expect(await load(before.id)).toEqual(after);
    });

    it('a passed case with no open question is 409 NOTHING_TO_CONFIRM', async () => {
      const c = await decided(storylineRx());
      const before = await load(c.id);
      expect(before.guaranteeStatus).toBe(GuaranteeStatus.ELIGIBLE);

      const res = await confirm(c.id, { shade: 'A2' }).expect(409);

      expect(res.body.message).toBe(NOTHING_TO_CONFIRM);
      expect(await load(c.id)).toEqual(before);
    });
  });

  describe('in RX_REVIEW', () => {
    it('the material alone finishes QC; the guarantee waits for the shade, then is ELIGIBLE', async () => {
      const c = await decided(conflictNoShadeRx());
      expect((await load(c.id)).status).toBe(CaseStatus.RX_REVIEW);
      expect((await detail(c.id)).rx!.confirmFields).toEqual([
        'material',
        'shade',
      ]);

      await confirm(c.id, { material: Material.ZIRCONIA }).expect(200);

      const passed = await load(c.id);
      expect(passed).toMatchObject({
        status: CaseStatus.QC_PASSED,
        guaranteeStatus: GuaranteeStatus.PENDING_RX,
        material: Material.ZIRCONIA,
        materialSource: FieldSource.TECHNICIAN,
        rxExtraction: { confirmedFields: { material: Material.ZIRCONIA } },
      });
      expect(passed.events.at(-1)!.payload).toMatchObject({
        fields: { material: Material.ZIRCONIA },
      });
      expect((await detail(c.id)).rx!.confirmFields).toEqual(['shade']);

      await confirm(c.id, { shade: 'A2' }).expect(200);

      const after = await load(c.id);
      expect(after).toMatchObject({
        status: CaseStatus.QC_PASSED,
        guaranteeStatus: GuaranteeStatus.ELIGIBLE,
        rxExtraction: {
          confirmedFields: { material: Material.ZIRCONIA, shade: 'A2' },
        },
      });
      expect(after.events.at(-1)!.payload).toEqual({
        kind: 'rx_confirmed',
        fields: { shade: 'A2' },
        guarantee: GuaranteeStatus.ELIGIBLE,
      });
    });

    it('a material and a shade both open may be confirmed together; passed is ELIGIBLE', async () => {
      const c = await decided(conflictNoShadeRx());

      await confirm(c.id, { material: Material.ZIRCONIA, shade: 'A2' }).expect(
        200,
      );

      const after = await load(c.id);
      expect(after).toMatchObject({
        status: CaseStatus.QC_PASSED,
        guaranteeStatus: GuaranteeStatus.ELIGIBLE,
        material: Material.ZIRCONIA,
        materialSource: FieldSource.TECHNICIAN,
        rxExtraction: {
          confirmedBy: 'J. Park',
          confirmedFields: { material: Material.ZIRCONIA, shade: 'A2' },
        },
      });
      expect(after.events.at(-1)!.payload).toMatchObject({
        fields: { material: Material.ZIRCONIA, shade: 'A2' },
        material: Material.ZIRCONIA,
        confirmed_by: 'J. Park',
      });
    });

    it('the material is needed even without a question about it, and a tooth with none is refused', async () => {
      const c = await decided(conflictNoShadeRx());

      const res = await confirm(c.id, { shade: 'A2' }).expect(400);
      expect(res.body.message).toBe(
        'The confirm must give the material: the prescription has an open question about it.',
      );
      await confirm(c.id, {
        material: Material.ZIRCONIA,
        shade: 'A2',
        toothFdi: 36,
      }).expect(400);
      expect((await load(c.id)).status).toBe(CaseStatus.RX_REVIEW);
    });
  });

  describe('in PENDING_REVIEW', () => {
    /** Flagged at 0.6 mm (zirconia from the notes) with `rx`'s issues, draft ready. */
    async function reviewable(rx: RxExtractResponse) {
      const c = await decided(rx, 0.6);
      await expect(router.route(c.id)).resolves.toBe('review');
      const [d] = (await load(c.id)).decisions;
      await expect(drafts.handle(d.id)).resolves.toBe('drafted');
      send.mockClear();
      engine.draftMessage.mockClear();
      return { ...c, decisionId: d.id };
    }

    it('a tooth-only confirm redrafts without the tooth question and leaves the threshold', async () => {
      const { id, qcRunId, decisionId } = await reviewable(lowToothRx());
      const before = await load(id);
      const findings = await prisma.qcFinding.findMany({ where: { qcRunId } });
      expect(findings.map((f) => f.type).sort()).toEqual([
        QcFindingType.CLEARANCE,
        QcFindingType.RX_LOW_CONFIDENCE,
      ]);

      const res = await confirm(id, { toothFdi: 36 }).expect(200);

      expect(res.body).toEqual({
        status: CaseStatus.PENDING_REVIEW,
        material: Material.ZIRCONIA,
        thresholdMm: 1.0,
      });
      const after = await load(id);
      expect(after).toMatchObject({
        status: CaseStatus.PENDING_REVIEW,
        material: Material.ZIRCONIA,
        materialSource: FieldSource.LLM,
        thresholdMm: before.thresholdMm,
        rxExtraction: { confirmedBy: 'J. Park' },
      });
      expect(after.events.at(-1)!.payload).toEqual({
        kind: 'rx_confirmed',
        fields: { toothFdi: 36 },
      });
      // The findings stay as QC recorded them.
      expect(await prisma.qcFinding.findMany({ where: { qcRunId } })).toEqual(
        findings,
      );
      expect(after.decisions[0].status).toBe(DecisionStatus.DRAFTING);
      expect(draftJobs()).toEqual([
        [QUEUES.messageDraft, { decisionId }, { singletonKey: decisionId }],
      ]);

      await expect(drafts.handle(decisionId)).resolves.toBe('drafted');
      const req = engine.draftMessage.mock.calls.at(-1)![0] as DraftRequest;
      expect(req.findings.map((f) => f.type)).toEqual(['clearance']);
      expect(req.findings[0]).toMatchObject({ threshold_mm: 1.0 });
    });

    it('a material confirm, then a shade confirm, each redraft without only what they settled', async () => {
      const { id, decisionId } = await reviewable(conflictNoShadeRx());
      const types = () =>
        (engine.draftMessage.mock.calls.at(-1)![0] as DraftRequest).findings
          .map((f) => f.type)
          .sort();

      await confirm(id, { material: Material.LITHIUM_DISILICATE }).expect(200);

      let c = await load(id);
      expect(c).toMatchObject({
        status: CaseStatus.PENDING_REVIEW,
        thresholdMm: 1.5,
      });
      expect(c.events.at(-1)!.payload).toEqual({
        kind: 'rx_confirmed',
        fields: { material: Material.LITHIUM_DISILICATE },
        material: Material.LITHIUM_DISILICATE,
        threshold_mm: 1.5,
      });
      await expect(drafts.handle(decisionId)).resolves.toBe('drafted');
      expect(types()).toEqual(['clearance', 'rx_missing']);

      await confirm(id, { shade: 'A2' }).expect(200);

      c = await load(id);
      expect(c.thresholdMm).toBe(1.5);
      expect(c.events.at(-1)!.payload).toEqual({
        kind: 'rx_confirmed',
        fields: { shade: 'A2' },
      });
      await expect(drafts.handle(decisionId)).resolves.toBe('drafted');
      expect(types()).toEqual(['clearance']);
    });

    it('a tooth confirm landing during a draft is not drafted over', async () => {
      const { id, decisionId } = await reviewable(lowToothRx());
      await prisma.decision.update({
        where: { id: decisionId },
        data: { status: DecisionStatus.DRAFTING },
      });
      engine.draftMessage.mockImplementationOnce(async () => {
        await confirm(id, { toothFdi: 36 }).expect(200);
        return draftResponse();
      });

      await expect(drafts.handle(decisionId)).resolves.toBe('drafted');

      expect(engine.draftMessage).toHaveBeenCalledTimes(2);
      const req = engine.draftMessage.mock.calls.at(-1)![0] as DraftRequest;
      expect(req.findings.map((f) => f.type)).toEqual(['clearance']);
    });
  });

  describe('settles per field', () => {
    /**
     * Like `decided`, with the stored extraction changed (`edit`) before QC
     * decides on it.
     */
    async function decidedAfter(
      rx: RxExtractResponse,
      minMm: number,
      edit: (caseId: string) => Promise<unknown>,
    ) {
      const c = await startedCase(prisma, h);
      h.rxExtract.mockResolvedValue(rx);
      h.clearance.mockResolvedValue(clearanceResponse(minMm));
      await h.rxWorker.handle(c.id);
      await edit(c.id);
      await h.qcWorker.handle(c.id, c.qcRunId);
      return c;
    }
    /** A confirm stored before the confirmed fields were kept. */
    const oldStyleConfirm = (caseId: string) =>
      prisma.rxExtraction.update({
        where: { caseId },
        data: { confirmedBy: 'Earlier tech', confirmedAt: new Date() },
      });

    it('an old-style confirm leaves an open shade open: PENDING_RX, not labelled confirmed', async () => {
      const { id } = await decidedAfter(noShadeRx(), 1.2, oldStyleConfirm);

      expect(await load(id)).toMatchObject({
        status: CaseStatus.QC_PASSED,
        guaranteeStatus: GuaranteeStatus.PENDING_RX,
        rxExtraction: { confirmedBy: 'Earlier tech', confirmedFields: null },
      });
      const open = await detail(id);
      expect(open.rx).toMatchObject({
        confirmFields: ['shade'],
        merge: {
          issues: [
            {
              settled: false,
              text: 'No shade was found on the form or in the notes.',
            },
          ],
        },
      });

      await confirm(id, { shade: 'A2' }).expect(200);

      expect(await load(id)).toMatchObject({
        guaranteeStatus: GuaranteeStatus.ELIGIBLE,
        rxExtraction: {
          confirmedBy: 'J. Park',
          confirmedFields: { shade: 'A2' },
        },
      });
    });

    it('an old-style confirm leaves the open shade in the findings, the routing and the draft', async () => {
      const { id, qcRunId } = await decidedAfter(
        noShadeRx(),
        0.6,
        oldStyleConfirm,
      );
      const findings = await prisma.qcFinding.findMany({ where: { qcRunId } });
      expect(findings.map((f) => f.type).sort()).toEqual([
        QcFindingType.CLEARANCE,
        QcFindingType.RX_MISSING,
      ]);

      await expect(router.route(id)).resolves.toBe('review');
      const [d] = (await load(id)).decisions;
      await expect(drafts.handle(d.id)).resolves.toBe('drafted');

      const req = engine.draftMessage.mock.calls.at(-1)![0] as DraftRequest;
      expect(req.findings.map((f) => f.type)).toEqual([
        'clearance',
        'rx_missing',
      ]);
    });

    it.each([
      ['a string', 'shade A2'],
      ['an array', [{ shade: 'A2' }]],
      ['values of the wrong kind', { shade: 5, toothFdi: '36' }],
    ])(
      'reads stored confirmed fields that are %s as nothing confirmed',
      async (_, stored) => {
        const { id } = await decidedAfter(lowToothRx(), 1.2, (caseId) =>
          prisma.rxExtraction.update({
            where: { caseId },
            data: { confirmedFields: stored },
          }),
        );

        expect((await load(id)).guaranteeStatus).toBe(
          GuaranteeStatus.PENDING_RX,
        );
        const c = await detail(id);
        expect(c.rx!.confirmedFields).toEqual({});
        expect(c.rx).toMatchObject({
          confirmFields: ['fdi'],
          merge: { issues: [{ settled: false }] },
        });
      },
    );

    it('a confirm giving every open field settles them all', async () => {
      const rx = lowToothRx();
      rx.merge.issues.push({
        type: 'rx_missing',
        field: 'shade',
        detail: 'shade not found',
      });
      const before = await pendingRx(rx);

      await confirm(before.id, { toothFdi: 36, shade: 'A2' }).expect(200);

      const c = await detail(before.id);
      expect(c.rx!.confirmFields).toEqual([]);
      expect(c.rx!.merge.issues.map((i) => [i.settled, i.text])).toEqual([
        [true, 'Confirmed: tooth 36 · Technician'],
        [true, 'Confirmed: shade A2 · Technician'],
      ]);
      expect(c.rx!.shadeMaxLength).toBe(16);
    });
  });

  describe.each([
    CaseStatus.AWAITING_DECISION,
    CaseStatus.ON_HOLD,
    CaseStatus.READY_FOR_DESIGN,
    CaseStatus.FOLLOW_UP,
  ])(
    'in %s',
    (status) => {
      /** Flagged at 0.6 mm with `rx`'s issues, reviewed and sent, then `status`. */
      async function waiting(rx: RxExtractResponse) {
        const c = await decided(rx, 0.6);
        await expect(router.route(c.id)).resolves.toBe('review');
        const [d] = (await load(c.id)).decisions;
        await expect(drafts.handle(d.id)).resolves.toBe('drafted');
        await http()
          .post(`/cases/${c.id}/decision-request/send`)
          .send({
            subject: DRAFT.subject,
            body: DRAFT.body,
            options: DRAFT.options,
            reviewedBy: 'Dana',
          })
          .expect(200);
        if (status !== CaseStatus.AWAITING_DECISION) {
          await h.transitions.transition(c.id, status, 'dentist', {});
        }
        send.mockClear();
        engine.draftMessage.mockClear();
        return c;
      }

      /** Shade and tooth both in question. */
      const toothAndShadeRx = () => {
        const rx = lowToothRx();
        rx.merge.issues.push({
          type: 'rx_missing',
          field: 'shade',
          detail: 'shade not found',
        });
        return rx;
      };

      it('settles one field at a time, then refuses a third confirm', async () => {
        const { id } = await waiting(toothAndShadeRx());

        await confirm(id, { toothFdi: 36 }).expect(200);
        expect((await detail(id)).rx!.confirmFields).toEqual(['shade']);
        await confirm(id, { shade: 'A2' }).expect(200);

        const after = await load(id);
        expect(after.status).toBe(status);
        expect(after.rxExtraction?.confirmedFields).toEqual({
          toothFdi: 36,
          shade: 'A2',
        });
        expect((await detail(id)).rx!.confirmFields).toEqual([]);
        expect(verifyChain(after.events).valid).toBe(true);
        const res = await confirm(id, { shade: 'A3' }).expect(409);
        expect(res.body.message).toBe(ALREADY_CONFIRMED);
      });

      it('a tooth other than the scanned tooth is 400 and changes nothing', async () => {
        const { id } = await waiting(otherToothRx());
        const before = await load(id);

        const res = await confirm(id, { toothFdi: 46 }).expect(400);

        expect(res.body.message).toBe(
          "The scan is of tooth 36, so the prescription can't be confirmed for tooth 46. Check the tooth with the dentist.",
        );
        expect(await load(id)).toEqual(before);
      });

      it('a field with no open question is 400 and changes nothing', async () => {
        const { id } = await waiting(noShadeRx());
        const before = await load(id);

        const res = await confirm(id, { toothFdi: 36 }).expect(400);

        expect(res.body.message).toBe(
          "The prescription has no open question about the tooth, so the confirm can't give one.",
        );
        expect(await load(id)).toEqual(before);
      });

      it.each([
        ['tooth', lowToothRx, { toothFdi: 36 }],
        ['shade', noShadeRx, { shade: 'A2' }],
      ] as const)(
        'records a %s-only confirm only: no job, the decision as it was',
        async (_, rx, fields) => {
          const { id, qcRunId } = await waiting(rx());
          const before = await load(id);
          expect(before.status).toBe(status);
          const findings = await prisma.qcFinding.findMany({
            where: { qcRunId },
          });

          const res = await confirm(id, fields).expect(200);

          expect(res.body).toEqual({
            status,
            material: Material.ZIRCONIA,
            thresholdMm: before.thresholdMm,
          });
          const after = await load(id);
          expect(after).toMatchObject({
            status,
            material: before.material,
            materialSource: before.materialSource,
            thresholdMm: before.thresholdMm,
            notifiedAt: before.notifiedAt,
            rxExtraction: { confirmedBy: 'J. Park', confirmedFields: fields },
          });
          expect(after.events).toHaveLength(before.events.length + 1);
          expect(after.events.at(-1)).toMatchObject({
            fromStatus: status,
            toStatus: status,
            payload: { kind: 'rx_confirmed', fields },
          });
          expect(after.events.at(-1)!.payload).toEqual({
            kind: 'rx_confirmed',
            fields,
          });
          expect(verifyChain(after.events).valid).toBe(true);
          expect(after.decisions).toEqual(before.decisions);
          expect(
            await prisma.qcFinding.findMany({ where: { qcRunId } }),
          ).toEqual(findings);
          expect(send).not.toHaveBeenCalled();
          expect(engine.draftMessage).not.toHaveBeenCalled();
        },
      );
    },
    20_000,
  );
});
