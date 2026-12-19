import type { components } from '@firstfit/contracts/engine';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { verifyChain } from '../src/cases/case-hash.js';
import { DecisionRouterService } from '../src/decisions/decision-router.service.js';
import { DraftWorker } from '../src/decisions/draft.worker.js';
import { LiveEvents } from '../src/events/live-events.service.js';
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
import { RxWorker } from '../src/rx/rx.worker.js';
import {
  clearanceResponse,
  conflictRx,
  harness,
  type Harness,
  startedCase,
} from './rx-fixtures.js';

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
    // Offered, so the dentist can choose it (FOLLOW_UP cases below).
    { key: 'call_me', label: 'Call me', consequence: 'We call you today.' },
  ],
};

const draftResponse = (draft: DecisionDraft = DRAFT): DraftResponse => ({
  draft,
  guardrail: { passed: true, violations: [] },
  source: 'llm',
  mode: 'mock',
  model: 'mock',
  attempts: 1,
  latency_ms: 3,
  input_tokens: null,
  output_tokens: null,
});

/** A lithium disilicate / PFM conflict: both 1.5 mm, zirconia is 1.0 mm. */
function ldsPfmConflictRx(): RxExtractResponse {
  const rx = conflictRx();
  rx.merge.candidate_materials = ['lithium_disilicate', 'pfm'];
  rx.merge.issues = [
    {
      type: 'rx_conflict',
      field: 'material',
      detail:
        "structured material 'pfm' differs from notes 'lithium_disilicate'",
    },
  ];
  return rx;
}

// The real app on the test database with a stub engine and a stub pg-boss
// (jobs are captured by `send`). The harness brings cases to QC_FLAGGED; the
// real router and draft worker take them to review and the dentist.
describe('Rx confirm while the case waits (integration)', () => {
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
  const confirm = (id: string, material: string) =>
    http()
      .post(`/cases/${id}/rx/confirm`)
      .send({ material, confirmedBy: 'J. Park' });
  const sendBody = {
    subject: DRAFT.subject,
    body: DRAFT.body,
    options: DRAFT.options,
    reviewedBy: 'Dana',
  };
  const draftJobs = () =>
    send.mock.calls.filter(([queue]) => queue === QUEUES.messageDraft);
  const draftRequest = (call = -1): DraftRequest =>
    engine.draftMessage.mock.calls.at(call)![0] as DraftRequest;

  /** Flagged at `minMm` on the Rx conflict, routed to review, draft ready. */
  async function reviewable(
    minMm = 0.6,
    rx: RxExtractResponse = conflictRx(),
  ): Promise<{ id: string; qcRunId: string; decisionId: string }> {
    const { id, qcRunId } = await startedCase(prisma, h, {
      rxStructured: { material: 'zirconia' },
      rxNotes: '#36 emax crown, A2',
    });
    h.rxExtract.mockResolvedValue(rx);
    h.clearance.mockResolvedValue(clearanceResponse(minMm));
    await h.rxWorker.handle(id);
    await h.qcWorker.handle(id, qcRunId);
    await expect(router.route(id)).resolves.toBe('review');
    const [d] = (await load(id)).decisions;
    await expect(drafts.handle(d.id)).resolves.toBe('drafted');
    send.mockClear();
    engine.draftMessage.mockClear();
    return { id, qcRunId, decisionId: d.id };
  }

  /** The reviewed draft sent to the dentist. */
  async function awaiting() {
    const c = await reviewable();
    await http()
      .post(`/cases/${c.id}/decision-request/send`)
      .send(sendBody)
      .expect(200);
    expect((await load(c.id)).status).toBe(CaseStatus.AWAITING_DECISION);
    send.mockClear();
    return c;
  }

  /** Checks the confirm left the case's status and timestamps as they were. */
  function expectUnmoved(
    before: Awaited<ReturnType<typeof load>>,
    after: Awaited<ReturnType<typeof load>>,
  ) {
    expect(after).toMatchObject({
      status: before.status,
      qcDoneAt: before.qcDoneAt,
      notifiedAt: before.notifiedAt,
      decidedAt: before.decidedAt,
      scanSubmittedAt: before.scanSubmittedAt,
      ingestedAt: before.ingestedAt,
    });
    expect(after.events).toHaveLength(before.events.length + 1);
    expect(after.events.slice(0, -1)).toEqual(before.events);
    expect(after.events.at(-1)).toMatchObject({
      fromStatus: before.status,
      toStatus: before.status,
      actor: 'J. Park',
      payload: { kind: 'rx_confirmed' },
    });
    expect(verifyChain(after.events)).toEqual({
      valid: true,
      brokenAtSeq: null,
    });
  }

  it('drafts a conflict with the materials in dispute', async () => {
    const { decisionId } = await reviewable();
    // Draft it again to see the request reviewable() made.
    await prisma.decision.update({
      where: { id: decisionId },
      data: { status: DecisionStatus.DRAFTING },
    });
    await drafts.handle(decisionId);

    const conflict = draftRequest().findings.find(
      (f) => f.type === 'rx_conflict',
    );
    expect(conflict?.candidate_materials).toEqual([
      'zirconia',
      'lithium_disilicate',
    ]);
    const clearance = draftRequest().findings.find(
      (f) => f.type === 'clearance',
    );
    expect(clearance?.candidate_materials ?? null).toBeNull();
  });

  describe('in PENDING_REVIEW', () => {
    it('records the confirm in place and redrafts without the material issue', async () => {
      const { id, qcRunId, decisionId } = await reviewable();
      const before = await load(id);

      const res = await confirm(id, Material.LITHIUM_DISILICATE).expect(200);

      expect(res.body).toEqual({
        status: CaseStatus.PENDING_REVIEW,
        material: Material.LITHIUM_DISILICATE,
        thresholdMm: 1.5,
      });
      const after = await load(id);
      expectUnmoved(before, after);
      expect(after.events.at(-1)!.payload).toEqual({
        kind: 'rx_confirmed',
        fields: { material: Material.LITHIUM_DISILICATE },
        material: Material.LITHIUM_DISILICATE,
        threshold_mm: 1.5,
      });
      expect(after).toMatchObject({
        material: Material.LITHIUM_DISILICATE,
        materialSource: FieldSource.TECHNICIAN,
        thresholdMm: 1.5,
        guaranteeStatus: before.guaranteeStatus,
        rxExtraction: { confirmedBy: 'J. Park' },
      });
      expect(after.rxExtraction?.confirmedAt).not.toBeNull();
      const clearance = await prisma.qcFinding.findFirstOrThrow({
        where: { qcRunId, type: QcFindingType.CLEARANCE },
      });
      expect(clearance).toMatchObject({ measuredMm: 0.6, thresholdMm: 1.5 });
      expect(after.decisions).toHaveLength(1);
      expect(after.decisions[0]).toMatchObject({
        id: decisionId,
        status: DecisionStatus.DRAFTING,
      });
      expect(after.decisions[0].draftRequestedAt!.getTime()).toBeGreaterThan(
        before.decisions[0].draftRequestedAt!.getTime(),
      );
      expect(draftJobs()).toEqual([
        [QUEUES.messageDraft, { decisionId }, { singletonKey: decisionId }],
      ]);

      engine.draftMessage.mockResolvedValue(
        draftResponse({ ...DRAFT, subject: 'Redrafted' }),
      );
      await expect(drafts.handle(decisionId)).resolves.toBe('drafted');

      const req = draftRequest();
      expect(req.findings).toHaveLength(1);
      expect(req.findings[0]).toMatchObject({
        type: 'clearance',
        material: 'lithium_disilicate',
        measured_mm: 0.6,
        threshold_mm: 1.5,
      });
      const d = await prisma.decision.findUniqueOrThrow({
        where: { id: decisionId },
      });
      expect(d.status).toBe(DecisionStatus.DRAFT_READY);
      expect((d.aiDraft as DraftResponse).draft.subject).toBe('Redrafted');
    });

    it('redrafts a decision still drafting', async () => {
      const { id, decisionId } = await reviewable();
      await prisma.decision.update({
        where: { id: decisionId },
        data: { status: DecisionStatus.DRAFTING },
      });

      await confirm(id, Material.LITHIUM_DISILICATE).expect(200);

      expect(draftJobs()).toHaveLength(1);
      await expect(drafts.handle(decisionId)).resolves.toBe('drafted');
      expect(draftRequest().findings.map((f) => f.type)).toEqual(['clearance']);
    });

    it('a draft started before the confirm is not stored over it', async () => {
      const { id, decisionId } = await reviewable();
      await prisma.decision.update({
        where: { id: decisionId },
        data: { status: DecisionStatus.DRAFTING },
      });
      // The confirm lands while the engine is writing the first draft.
      engine.draftMessage.mockImplementationOnce(async () => {
        await confirm(id, Material.LITHIUM_DISILICATE).expect(200);
        return draftResponse({ ...DRAFT, subject: 'Stale' });
      });
      engine.draftMessage.mockResolvedValueOnce(
        draftResponse({ ...DRAFT, subject: 'Fresh' }),
      );

      await expect(drafts.handle(decisionId)).resolves.toBe('drafted');

      const d = await prisma.decision.findUniqueOrThrow({
        where: { id: decisionId },
      });
      expect((d.aiDraft as DraftResponse).draft.subject).toBe('Fresh');
      expect(draftRequest().findings.map((f) => f.type)).toEqual(['clearance']);
    });

    it('gives up after three drafts the material kept changing under, leaving it DRAFTING', async () => {
      const { id, decisionId } = await reviewable();
      await prisma.decision.update({
        where: { id: decisionId },
        data: { status: DecisionStatus.DRAFTING },
      });
      const warn = vi.spyOn(Logger.prototype, 'warn');
      // Every draft finishes after the case's material source changed.
      let flip = false;
      engine.draftMessage.mockImplementation(async () => {
        flip = !flip;
        await prisma.case.update({
          where: { id },
          data: { materialSource: flip ? FieldSource.TECHNICIAN : null },
        });
        return draftResponse();
      });

      await expect(drafts.handle(decisionId)).resolves.toBe('skipped');

      expect(engine.draftMessage).toHaveBeenCalledTimes(3);
      expect(
        (await prisma.decision.findUniqueOrThrow({ where: { id: decisionId } }))
          .status,
      ).toBe(DecisionStatus.DRAFTING);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(`decision ${decisionId}`),
      );
    });

    it('a material whose minimum the scan meets is 409 with a plain reason and changes nothing', async () => {
      // Flagged at 1.5 mm (both candidates); zirconia needs only 1.0 mm.
      const { id, qcRunId } = await reviewable(1.2, ldsPfmConflictRx());
      const before = await load(id);
      const findings = await prisma.qcFinding.findMany({ where: { qcRunId } });

      const res = await confirm(id, Material.ZIRCONIA).expect(409);

      expect(res.body.message).toBe(
        "The scan meets the minimum for zirconia, so this case can't stay flagged with that material. Check the material with the dentist.",
      );
      expect(await load(id)).toEqual(before);
      expect(await prisma.qcFinding.findMany({ where: { qcRunId } })).toEqual(
        findings,
      );
      expect(draftJobs()).toHaveLength(0);
    });

    it('a second confirm is 409 with a plain reason and appends nothing', async () => {
      const { id } = await reviewable();
      await confirm(id, Material.LITHIUM_DISILICATE).expect(200);
      const before = await load(id);

      const res = await confirm(id, Material.ZIRCONIA).expect(409);

      expect(res.body.message).toBe('The prescription is already confirmed.');
      expect(await load(id)).toEqual(before);
      expect(draftJobs()).toHaveLength(1);
    });

    it('confirm then send: the send is refused until the new draft is ready', async () => {
      const { id, decisionId } = await reviewable();

      await confirm(id, Material.LITHIUM_DISILICATE).expect(200);
      await http()
        .post(`/cases/${id}/decision-request/send`)
        .send(sendBody)
        .expect(409);

      expect((await load(id)).status).toBe(CaseStatus.PENDING_REVIEW);
      await drafts.handle(decisionId);
      await http()
        .post(`/cases/${id}/decision-request/send`)
        .send(sendBody)
        .expect(200);
    });

    it('a confirm racing a send is serialised under the case lock', async () => {
      const { id, decisionId } = await reviewable();
      const before = await load(id);

      const [confirmed, sent] = await Promise.all([
        confirm(id, Material.LITHIUM_DISILICATE),
        http().post(`/cases/${id}/decision-request/send`).send(sendBody),
      ]);

      expect(confirmed.status).toBe(200);
      const after = await load(id);
      const d = after.decisions[0];
      expect(after.events).toHaveLength(
        before.events.length + 1 + (sent.status === 200 ? 1 : 0),
      );
      expect(verifyChain(after.events).valid).toBe(true);
      const confirmEvent = after.events.find(
        (e) => (e.payload as { kind?: string }).kind === 'rx_confirmed',
      );
      if (sent.status === 200) {
        // The send won: the confirm was recorded on the sent case only.
        expect(after.status).toBe(CaseStatus.AWAITING_DECISION);
        expect(confirmEvent).toMatchObject({
          fromStatus: CaseStatus.AWAITING_DECISION,
          toStatus: CaseStatus.AWAITING_DECISION,
        });
        expect(d.status).toBe(DecisionStatus.SENT);
        expect((d.finalMessage as DecisionDraft).body).toBe(DRAFT.body);
        expect(draftJobs()).toHaveLength(0);
      } else {
        // The confirm won: the draft is redone and the send refused.
        expect(sent.status).toBe(409);
        expect(after.status).toBe(CaseStatus.PENDING_REVIEW);
        expect(confirmEvent).toMatchObject({
          fromStatus: CaseStatus.PENDING_REVIEW,
        });
        expect(d.status).toBe(DecisionStatus.DRAFTING);
        expect(d.sentAt).toBeNull();
        expect(draftJobs()).toEqual([
          [QUEUES.messageDraft, { decisionId }, { singletonKey: decisionId }],
        ]);
      }
    });
  });

  describe.each([CaseStatus.AWAITING_DECISION, CaseStatus.ON_HOLD])(
    'in %s',
    (status) => {
      async function waiting() {
        const c = await awaiting();
        if (status === CaseStatus.ON_HOLD) {
          await h.transitions.transition(
            c.id,
            CaseStatus.ON_HOLD,
            'dentist',
            {},
          );
        }
        return c;
      }

      it('records the confirm only; the sent request stays as it was', async () => {
        const { id, qcRunId } = await waiting();
        const before = await load(id);
        const findings = await prisma.qcFinding.findMany({
          where: { qcRunId },
        });

        const res = await confirm(id, Material.LITHIUM_DISILICATE).expect(200);

        expect(res.body).toEqual({
          status,
          material: Material.LITHIUM_DISILICATE,
          thresholdMm: 1.0,
        });
        const after = await load(id);
        expectUnmoved(before, after);
        expect(after.events.at(-1)!.payload).toEqual({
          kind: 'rx_confirmed',
          fields: { material: Material.LITHIUM_DISILICATE },
          material: Material.LITHIUM_DISILICATE,
        });
        expect(after.decisions).toEqual(before.decisions);
        expect(after).toMatchObject({
          material: Material.LITHIUM_DISILICATE,
          materialSource: FieldSource.TECHNICIAN,
          thresholdMm: before.thresholdMm,
          rxExtraction: { confirmedBy: 'J. Park' },
        });
        expect(await prisma.qcFinding.findMany({ where: { qcRunId } })).toEqual(
          findings,
        );
        expect(send).not.toHaveBeenCalled();
        expect(engine.draftMessage).not.toHaveBeenCalled();
      });

      it('a second confirm is 409 and appends nothing', async () => {
        const { id } = await waiting();
        await confirm(id, Material.LITHIUM_DISILICATE).expect(200);
        const before = await load(id);

        const res = await confirm(id, Material.ZIRCONIA).expect(409);

        expect(res.body.message).toBe('The prescription is already confirmed.');
        expect(await load(id)).toEqual(before);
      });
    },
  );

  describe.each([
    [CaseStatus.READY_FOR_DESIGN, 'PROCEED'],
    [CaseStatus.FOLLOW_UP, 'CALL_ME'],
  ] as const)(
    'in %s (the dentist chose %s)',
    (status, choice) => {
      /** Sent with the material still in question, then the dentist's choice. */
      async function decided() {
        const c = await awaiting();
        const link = await http()
          .post(`/cases/${c.id}/decision-request/link`)
          .expect(200);
        const token = (link.body.dentistUrl as string).split('/d/')[1]!;
        await http()
          .post(`/d/${token}/decision`)
          .send({ choice, decidedBy: 'DENTIST' })
          .expect(200);
        expect((await load(c.id)).status).toBe(status);
        send.mockClear();
        return c;
      }

      it('records the confirm only: the decision, threshold and finding stay as they were', async () => {
        const { id, qcRunId } = await decided();
        const before = await load(id);
        const findings = await prisma.qcFinding.findMany({
          where: { qcRunId },
        });

        const res = await confirm(id, Material.LITHIUM_DISILICATE).expect(200);

        expect(res.body).toEqual({
          status,
          material: Material.LITHIUM_DISILICATE,
          thresholdMm: before.thresholdMm,
        });
        const after = await load(id);
        expectUnmoved(before, after);
        expect(after.events.at(-1)!.payload).toEqual({
          kind: 'rx_confirmed',
          fields: { material: Material.LITHIUM_DISILICATE },
          material: Material.LITHIUM_DISILICATE,
        });
        // The decision row, with the message the dentist has, byte for byte.
        expect(JSON.stringify(after.decisions)).toBe(
          JSON.stringify(before.decisions),
        );
        expect(after).toMatchObject({
          material: Material.LITHIUM_DISILICATE,
          materialSource: FieldSource.TECHNICIAN,
          thresholdMm: before.thresholdMm,
          guaranteeStatus: before.guaranteeStatus,
          guaranteeExcludedFindingId: before.guaranteeExcludedFindingId,
          rxExtraction: { confirmedBy: 'J. Park' },
        });
        expect(await prisma.qcFinding.findMany({ where: { qcRunId } })).toEqual(
          findings,
        );
        expect(send).not.toHaveBeenCalled();
        expect(engine.draftMessage).not.toHaveBeenCalled();

        const detail = (await http().get(`/cases/${id}`).expect(200)).body;
        expect(detail.status).toBe(status);
        expect(detail.rx.confirmFields).toEqual([]);
        expect(
          detail.rx.merge.issues.map((i: { settled: boolean }) => i.settled),
        ).toEqual([true]);
      });

      it('keeps the guarantee as the dentist left it', async () => {
        const { id } = await decided();
        const before = await load(id);
        if (status === CaseStatus.READY_FOR_DESIGN) {
          expect(before.guaranteeStatus).toBe(GuaranteeStatus.EXCLUDED);
        }

        await confirm(id, Material.LITHIUM_DISILICATE).expect(200);

        expect((await load(id)).guaranteeStatus).toBe(before.guaranteeStatus);
      });

      it('a second confirm is 409 and appends nothing', async () => {
        const { id } = await decided();
        await confirm(id, Material.LITHIUM_DISILICATE).expect(200);
        const before = await load(id);

        const res = await confirm(id, Material.ZIRCONIA).expect(409);

        expect(res.body.message).toBe('The prescription is already confirmed.');
        expect(await load(id)).toEqual(before);
      });

      it('a material outside the Rx values is 400 and changes nothing', async () => {
        const { id } = await decided();
        const before = await load(id);

        await confirm(id, 'unobtainium').expect(400);

        expect(await load(id)).toEqual(before);
      });

      it('a shade longer than the cap is 400 and changes nothing', async () => {
        const { id } = await decided();
        const before = await load(id);

        const res = await http()
          .post(`/cases/${id}/rx/confirm`)
          .send({ shade: 'A'.repeat(17), confirmedBy: 'J. Park' })
          .expect(400);

        expect(res.body.message).toBe('shade must be 1 to 16 characters');
        expect(await load(id)).toEqual(before);
      });

      it('a material confirm leaves the threshold and a waiting guarantee as they are', async () => {
        const { id, qcRunId } = await decided();
        // A guarantee still waiting on the Rx, with a material the scan's
        // 0.60 mm would not pass: still recorded only, never measured again.
        await prisma.case.update({
          where: { id },
          data: { guaranteeStatus: GuaranteeStatus.PENDING_RX },
        });
        const before = await load(id);
        const findings = await prisma.qcFinding.findMany({
          where: { qcRunId },
        });

        const res = await confirm(id, Material.LITHIUM_DISILICATE).expect(200);

        expect(res.body).toEqual({
          status,
          material: Material.LITHIUM_DISILICATE,
          thresholdMm: before.thresholdMm,
        });
        const after = await load(id);
        expectUnmoved(before, after);
        expect(after).toMatchObject({
          thresholdMm: before.thresholdMm,
          guaranteeStatus: GuaranteeStatus.PENDING_RX,
        });
        expect(after.events.at(-1)!.payload).toEqual({
          kind: 'rx_confirmed',
          fields: { material: Material.LITHIUM_DISILICATE },
          material: Material.LITHIUM_DISILICATE,
        });
        expect(await prisma.qcFinding.findMany({ where: { qcRunId } })).toEqual(
          findings,
        );
      });
    },
    20_000,
  );

  it('publishes the live update after the confirm has committed', async () => {
    const { id } = await awaiting();
    const seen: Promise<unknown>[] = [];
    const sub = app
      .get(LiveEvents)
      .stream()
      .subscribe((e) => {
        if (e.type === 'ping') return;
        seen.push(
          prisma.case
            .findUniqueOrThrow({ where: { id } })
            .then((c) => ({ data: e.data, source: c.materialSource })),
        );
      });
    try {
      await confirm(id, Material.LITHIUM_DISILICATE).expect(200);
    } finally {
      sub.unsubscribe();
    }

    expect(await Promise.all(seen)).toEqual([
      {
        data: { caseId: id, status: CaseStatus.AWAITING_DECISION },
        source: FieldSource.TECHNICIAN,
      },
    ]);
  });

  it('a rescan after a confirm on hold passes ELIGIBLE with the confirmed material', async () => {
    const { id } = await awaiting();
    await h.transitions.transition(id, CaseStatus.ON_HOLD, 'dentist', {});
    await confirm(id, Material.LITHIUM_DISILICATE).expect(200);

    const second = await h.queue.start(id);
    h.clearance.mockResolvedValue(clearanceResponse(1.6));
    await h.qcWorker.handle(id, second.qcRunId);

    const c = await load(id);
    expect(c).toMatchObject({
      status: CaseStatus.QC_PASSED,
      guaranteeStatus: GuaranteeStatus.ELIGIBLE,
      material: Material.LITHIUM_DISILICATE,
      thresholdMm: 1.5,
    });
    expect(verifyChain(c.events).valid).toBe(true);
  });

  it.each([
    [
      CaseStatus.QC_FLAGGED,
      "This case is QC flagged, so its prescription can't be confirmed now.",
    ],
    [
      CaseStatus.SHIPPED,
      "This case is shipped, so its prescription can't be confirmed now.",
    ],
    [
      CaseStatus.REMAKE_REVIEW,
      "This case is remake review, so its prescription can't be confirmed now.",
    ],
  ])('%s is 409 with a plain reason', async (status, reason) => {
    const { id, qcRunId } = await startedCase(prisma, h, {
      rxStructured: { material: 'zirconia' },
      rxNotes: '#36 emax crown, A2',
    });
    h.rxExtract.mockResolvedValue(conflictRx());
    h.clearance.mockResolvedValue(clearanceResponse(0.6));
    await h.rxWorker.handle(id);
    await h.qcWorker.handle(id, qcRunId);
    // Flagged with the material question open; then moved on.
    await prisma.case.update({ where: { id }, data: { status } });
    const before = await load(id);

    const res = await confirm(id, Material.LITHIUM_DISILICATE).expect(409);

    expect(res.body.message).toBe(reason);
    expect(await load(id)).toEqual(before);
  });

  it('QC_RUNNING is 409 and appends nothing', async () => {
    const { id } = await startedCase(prisma, h);
    const before = await load(id);

    const res = await confirm(id, Material.ZIRCONIA).expect(409);

    expect(res.body.message).toBe(
      "This case is QC running, so its prescription can't be confirmed now.",
    );
    expect(await load(id)).toEqual(before);
  });
});
