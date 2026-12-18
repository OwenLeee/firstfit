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
      expect(open.rx!.teeth).toHaveLength(32);
      expect(open.rx!.teeth).toContain(36);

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

    it('a confirm leaving out an open field is 400 with a plain reason and changes nothing', async () => {
      const rx = lowToothRx();
      rx.merge.issues.push({
        type: 'rx_missing',
        field: 'shade',
        detail: 'shade not found',
      });
      const before = await pendingRx(rx);

      const res = await confirm(before.id, { toothFdi: 36 }).expect(400);

      expect(res.body.message).toBe(
        'The confirm must give the shade: the prescription has an open question about it.',
      );
      expect(await load(before.id)).toEqual(before);

      await confirm(before.id, { toothFdi: 36, shade: 'A2' }).expect(200);
      expect((await load(before.id)).guaranteeStatus).toBe(
        GuaranteeStatus.ELIGIBLE,
      );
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

    it('a tooth other than the scanned tooth is 409 and changes nothing', async () => {
      const before = await pendingRx(otherToothRx());

      const res = await confirm(before.id, { toothFdi: 46 }).expect(409);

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
    it('a material and a shade both open are confirmed together; passed is ELIGIBLE', async () => {
      const c = await decided(conflictNoShadeRx());
      expect((await load(c.id)).status).toBe(CaseStatus.RX_REVIEW);
      expect((await detail(c.id)).rx!.confirmFields).toEqual([
        'material',
        'shade',
      ]);

      const missing = await confirm(c.id, {
        material: Material.ZIRCONIA,
      }).expect(400);
      expect(missing.body.message).toBe(
        'The confirm must give the shade: the prescription has an open question about it.',
      );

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
});
