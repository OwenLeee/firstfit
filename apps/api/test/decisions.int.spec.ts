import type { components } from '@firstfit/contracts/engine';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { CasesApiModule } from '../src/cases/cases-api.module.js';
import { CaseTransitionsService } from '../src/cases/case-transitions.service.js';
import { verifyChain } from '../src/cases/case-hash.js';
import { computeDecisionHash } from '../src/decisions/decision-hash.js';
import { DecisionsModule } from '../src/decisions/decisions.module.js';
import { DraftWorker } from '../src/decisions/draft.worker.js';
import { hashToken } from '../src/decisions/magic-link.js';
import { config } from '../src/config.js';
import { CaseStatus, DecisionStatus } from '../src/generated/prisma/enums.js';
import { BossService } from '../src/jobs/boss.service.js';
import { QUEUES } from '../src/jobs/queues.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  DECISION_ROUTER,
  type DecisionRouter,
} from '../src/qc/decision-router.js';
import { EngineClient } from '../src/qc/engine.client.js';
import { engineError } from '../src/qc/engine-error.js';
import { Sweeper } from '../src/qc/sweeper.js';
import {
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import {
  clearanceResponse,
  conflictRx,
  harness,
  type Harness,
  startedCase,
  storylineRx,
} from './rx-fixtures.js';

type DecisionDraft = components['schemas']['DecisionDraft'];
type DraftResponse = components['schemas']['DraftResponse'];

const AI_DRAFT: DecisionDraft = {
  subject: 'Tooth 36: drafted',
  body: 'The scan for tooth 36 shows 0.60 mm of occlusal clearance.',
  cited_findings: [],
  options: [
    { key: 'rescan', label: 'Rescan now', consequence: 'Date unchanged.' },
    {
      key: 'proceed',
      label: 'Proceed as is',
      consequence: 'The clearance guarantee does not apply to tooth 36.',
    },
  ],
};

function draftResponse(): DraftResponse {
  return {
    draft: AI_DRAFT,
    guardrail: { passed: true, violations: [] },
    source: 'llm',
    mode: 'mock',
    model: 'mock',
    attempts: 1,
    latency_ms: 3,
    input_tokens: null,
    output_tokens: null,
  };
}

// The real DecisionsModule on the test database with a stub engine; jobs are
// captured by `send`. Cases reach QC_FLAGGED through the QC services, then
// the real router and draft worker take them to a reviewable draft.
describe('Decisions (integration)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let router: DecisionRouter;
  let drafts: DraftWorker;
  let h: Harness;
  const send = vi.fn();
  const engine = {
    renderMessage: vi.fn(),
    draftMessage: vi.fn(),
    checkMessage: vi.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DecisionsModule, CasesApiModule],
    })
      .overrideProvider(EngineClient)
      .useValue(engine)
      .overrideProvider(BossService)
      .useValue({ send, boss: { work: vi.fn() } })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    prisma = app.get(PrismaService);
    router = app.get(DECISION_ROUTER);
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
    engine.renderMessage.mockReset().mockResolvedValue({
      message: AI_DRAFT,
      guardrail: { passed: true, violations: [] },
    });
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
      include: { events: { orderBy: { seq: 'asc' } }, decisions: true },
    });

  async function flagged(kind: 'conflict' | 'storyline'): Promise<string> {
    const conflict = kind === 'conflict';
    const { id, qcRunId } = await startedCase(
      prisma,
      h,
      conflict
        ? { rxStructured: { material: 'zirconia' }, rxNotes: '#36 emax crown' }
        : {},
    );
    h.clearance.mockResolvedValue(clearanceResponse(0.6));
    h.rxExtract.mockResolvedValue(conflict ? conflictRx() : storylineRx());
    await h.qcWorker.handle(id, qcRunId);
    await h.rxWorker.handle(id);
    return id;
  }

  /** A case in PENDING_REVIEW whose draft is ready; returns case and decision ids. */
  async function reviewable(): Promise<{ id: string; decisionId: string }> {
    const id = await flagged('conflict');
    await expect(router.route(id)).resolves.toBe('review');
    const [d] = (await load(id)).decisions;
    await expect(drafts.handle(d.id)).resolves.toBe('drafted');
    return { id, decisionId: d.id };
  }

  const sendBody = (over: Partial<DecisionDraft> = {}) => ({
    subject: AI_DRAFT.subject,
    body: AI_DRAFT.body,
    options: AI_DRAFT.options,
    reviewedBy: 'Dana',
    ...over,
  });
  const post = (id: string, action: string, body?: object) =>
    http().post(`/cases/${id}/decision-request/${action}`).send(body);

  it('send stores edits and returns a link', async () => {
    const { id, decisionId } = await reviewable();

    const res = await post(
      id,
      'send',
      sendBody({ body: `${AI_DRAFT.body} Call us.` }),
    ).expect(200);

    expect(res.body.dentistUrl).toMatch(
      new RegExp(`^${config.publicWebUrl}/d/[A-Za-z0-9_-]{43}$`),
    );
    const token = (res.body.dentistUrl as string).split('/d/')[1];
    const c = await load(id);
    expect(c.status).toBe(CaseStatus.AWAITING_DECISION);
    expect(c.notifiedAt).not.toBeNull();
    const d = c.decisions[0];
    expect(d.status).toBe(DecisionStatus.SENT);
    expect(d.reviewedBy).toBe('Dana');
    expect(d.tokenHash).toBe(hashToken(token));
    expect(d.tokenExpiresAt!.toISOString()).toBe(res.body.expiresAt);
    expect(d.sentAt!.getTime()).toBe(c.notifiedAt!.getTime());
    expect((d.finalMessage as DecisionDraft).body).toBe(
      `${AI_DRAFT.body} Call us.`,
    );
    const event = c.events.at(-1)!;
    expect(event.fromStatus).toBe(CaseStatus.PENDING_REVIEW);
    expect(event.actor).toBe('Dana');
    const hash = computeDecisionHash({
      caseId: id,
      qcRunId: d.qcRunId,
      approvalMode: d.approvalMode,
      policyId: d.policyId,
      templateId: d.templateId,
      templateVersion: d.templateVersion,
      language: d.language,
      findingIds: d.findingIds,
      finalMessage: d.finalMessage,
      sentAt: d.sentAt!.toISOString(),
    });
    expect(d.hash).toBe(hash);
    expect(event.payload).toEqual({
      decision_id: decisionId,
      decision_hash: hash,
      approval_mode: 'technician',
      reviewed_by: 'Dana',
      edited_fields: ['body'],
    });
    expect(verifyChain(c.events).valid).toBe(true);

    const detail = await http().get(`/cases/${id}`).expect(200);
    expect(detail.body.approvalMode).toBe('TECHNICIAN');
    expect(detail.body.decision).toMatchObject({
      id: decisionId,
      status: 'SENT',
      approvalMode: 'TECHNICIAN',
      policy: null,
      reviewedBy: 'Dana',
      draftError: null,
      choice: null,
    });
    expect(detail.body.decision.aiDraft.draft.subject).toBe(AI_DRAFT.subject);
    expect(detail.body.chain).toEqual({ valid: true, brokenAtSeq: null });
  });

  it('the case log check catches an edit to the sent message', async () => {
    const { id } = await reviewable();
    await post(id, 'send', sendBody()).expect(200);
    const sendSeq = (await load(id)).events.at(-1)!.seq;

    await prisma.$executeRaw`UPDATE "Decision" SET "finalMessage" = jsonb_set("finalMessage", '{body}', '"Edited."') WHERE "caseId" = ${id}::uuid`;

    const detail = await http().get(`/cases/${id}`).expect(200);
    expect(detail.body.chain).toEqual({ valid: false, brokenAtSeq: sendSeq });
  });

  it('send with a failing guardrail is 422 and changes nothing', async () => {
    const { id } = await reviewable();
    const before = await load(id);
    engine.checkMessage.mockResolvedValue({
      passed: false,
      violations: ['forbidden phrase: fault'],
    });

    const res = await post(id, 'send', sendBody()).expect(422);

    expect(res.body).toMatchObject({ violations: ['forbidden phrase: fault'] });
    const after = await load(id);
    expect(after.status).toBe(CaseStatus.PENDING_REVIEW);
    expect(after.events).toHaveLength(before.events.length);
    expect(after.decisions[0].status).toBe(DecisionStatus.DRAFT_READY);
    expect(after.decisions[0].tokenHash).toBeNull();
  });

  it('send with the engine down is 503 and changes nothing', async () => {
    const { id } = await reviewable();
    engine.checkMessage.mockRejectedValue(new TypeError('fetch failed'));

    await post(id, 'send', sendBody()).expect(503);

    expect((await load(id)).status).toBe(CaseStatus.PENDING_REVIEW);
  });

  it('send is 503 when the checker is busy and 400 when it refuses the request', async () => {
    const { id } = await reviewable();
    for (const status of [408, 429]) {
      engine.checkMessage.mockRejectedValue(
        engineError('/v1/messages/check', status, null),
      );
      await post(id, 'send', sendBody()).expect(503);
    }
    engine.checkMessage.mockRejectedValue(
      engineError('/v1/messages/check', 422, null),
    );
    await post(id, 'send', sendBody()).expect(400);

    expect((await load(id)).status).toBe(CaseStatus.PENDING_REVIEW);
  });

  it('send without an AI draft records all fields as edited', async () => {
    const id = await flagged('conflict');
    await router.route(id);
    const [d] = (await load(id)).decisions;
    engine.draftMessage.mockRejectedValue(new Error('engine down'));
    await expect(
      drafts.processJob({
        data: { decisionId: d.id },
        retryCount: 1,
        retryLimit: 1,
      }),
    ).rejects.toThrow();
    const stuck = await prisma.decision.findUniqueOrThrow({
      where: { id: d.id },
    });
    expect(stuck.status).toBe(DecisionStatus.DRAFT_READY);
    expect(stuck.aiDraft).toBeNull();

    await post(id, 'send', sendBody()).expect(200);

    const c = await load(id);
    expect(c.events.at(-1)!.payload).toMatchObject({
      edited_fields: ['subject', 'body', 'options'],
    });
    expect((c.decisions[0].finalMessage as DecisionDraft).subject).toBe(
      AI_DRAFT.subject,
    );
  });

  it('send keeps each option label fixed by key, whatever label was sent', async () => {
    const { id } = await reviewable();
    const relabelled = [
      { key: 'rescan', label: 'Rescan', consequence: 'Date unchanged.' },
      {
        key: 'proceed',
        label: 'Go ahead with this scan',
        consequence: 'The clearance guarantee does not apply to tooth 36.',
      },
      { key: 'call_me', consequence: 'We call you today.' },
    ];

    await post(id, 'send', { ...sendBody(), options: relabelled }).expect(200);

    const pinned = [
      { key: 'rescan', label: 'Rescan now', consequence: 'Date unchanged.' },
      {
        key: 'proceed',
        label: 'Proceed as is',
        consequence: 'The clearance guarantee does not apply to tooth 36.',
      },
      { key: 'call_me', label: 'Call me', consequence: 'We call you today.' },
    ];
    expect(engine.checkMessage.mock.calls[0]![0].message.options).toEqual(
      pinned,
    );
    const c = await load(id);
    expect((c.decisions[0].finalMessage as DecisionDraft).options).toEqual(
      pinned,
    );
    const detail = await http().get(`/cases/${id}`).expect(200);
    expect(detail.body.decision.finalMessage.options).toEqual(pinned);
    expect(detail.body.decision.optionLabels).toEqual({
      rescan: 'Rescan now',
      proceed: 'Proceed as is',
      call_me: 'Call me',
    });
  });

  it('a draft stored with other labels reads and sends with the fixed labels', async () => {
    engine.draftMessage.mockResolvedValue({
      ...draftResponse(),
      draft: {
        ...AI_DRAFT,
        options: [
          { key: 'rescan', label: 'Rescan', consequence: 'Date unchanged.' },
          {
            key: 'proceed',
            label: 'Go ahead with this scan',
            consequence: 'The clearance guarantee does not apply to tooth 36.',
          },
        ],
      },
    });
    const { id } = await reviewable();

    const detail = await http().get(`/cases/${id}`).expect(200);
    expect(detail.body.decision.aiDraft.draft.options).toEqual(
      AI_DRAFT.options,
    );

    // Sending the draft as shown is not an edit of the options.
    await post(id, 'send', sendBody()).expect(200);
    expect((await load(id)).events.at(-1)!.payload).toMatchObject({
      edited_fields: [],
    });
  });

  it('send rejects a malformed body', async () => {
    const { id } = await reviewable();
    await post(id, 'send', sendBody({ options: [] })).expect(400);
    await post(id, 'send', { ...sendBody(), reviewedBy: ' ' }).expect(400);
  });

  it('send rejects over-long text and repeated option keys', async () => {
    const { id } = await reviewable();
    const [rescan, proceed] = AI_DRAFT.options;
    const long = (n: number) => 'x'.repeat(n);

    for (const body of [
      sendBody({ subject: long(201) }),
      sendBody({ body: long(4001) }),
      sendBody({ options: [rescan!, { ...proceed!, consequence: long(501) }] }),
      { ...sendBody(), reviewedBy: long(101) },
      sendBody({ options: [rescan!, proceed!, proceed!] }),
    ]) {
      await post(id, 'send', body).expect(400);
    }
    expect(engine.checkMessage).not.toHaveBeenCalled();
    expect((await load(id)).status).toBe(CaseStatus.PENDING_REVIEW);

    await post(
      id,
      'send',
      sendBody({ subject: long(200), body: long(4000) }),
    ).expect(200);
  });

  it('two sends at once record one', async () => {
    const { id } = await reviewable();

    const results = await Promise.all([
      post(id, 'send', sendBody()),
      post(id, 'send', sendBody()),
    ]);

    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    const c = await load(id);
    expect(
      c.events.filter((e) => e.toStatus === CaseStatus.AWAITING_DECISION),
    ).toHaveLength(1);
    expect(c.decisions[0].status).toBe(DecisionStatus.SENT);
  });

  it('redraft sends a new draft job and clears the error', async () => {
    const { id, decisionId } = await reviewable();
    send.mockClear();

    await post(id, 'redraft').expect(202);

    const d = await prisma.decision.findUniqueOrThrow({
      where: { id: decisionId },
    });
    expect(d.status).toBe(DecisionStatus.DRAFTING);
    expect(d.draftError).toBeNull();
    expect(send).toHaveBeenCalledWith(
      QUEUES.messageDraft,
      { decisionId },
      { singletonKey: decisionId },
    );
    // Drafting again: a second redraft is refused until a draft is ready.
    await post(id, 'redraft').expect(409);
  });

  it('redraft outside PENDING_REVIEW is 409', async () => {
    const { id } = await reviewable();
    await post(id, 'send', sendBody()).expect(200);

    await post(id, 'redraft').expect(409);

    const unknown = '00000000-0000-4000-8000-000000000000';
    await post(unknown, 'redraft').expect(404);
  });

  it('link rotation invalidates the old token', async () => {
    const { id } = await reviewable();
    const first = await post(id, 'send', sendBody()).expect(200);
    const oldHash = hashToken(
      (first.body.dentistUrl as string).split('/d/')[1],
    );
    const eventsBefore = (await load(id)).events.length;

    const res = await post(id, 'link').expect(200);

    const newHash = hashToken((res.body.dentistUrl as string).split('/d/')[1]);
    expect(newHash).not.toBe(oldHash);
    expect(
      await prisma.decision.findUnique({ where: { tokenHash: oldHash } }),
    ).toBeNull();
    const d = await prisma.decision.findUnique({
      where: { tokenHash: newHash },
    });
    expect(d?.tokenExpiresAt!.toISOString()).toBe(res.body.expiresAt);
    expect((await load(id)).events).toHaveLength(eventsBefore);
  });

  it('link rotation without a sent request is 409', async () => {
    const { id } = await reviewable();
    await post(id, 'link').expect(409);
  });

  /** A sent case whose link ends at `expiresAt`; returns ids and its token hash. */
  async function sentLink(expiresAt: Date) {
    const { id, decisionId } = await reviewable();
    await post(id, 'send', sendBody()).expect(200);
    const d = await prisma.decision.update({
      where: { id: decisionId },
      data: { tokenExpiresAt: expiresAt },
    });
    return { id, decisionId, oldHash: d.tokenHash! };
  }
  const expirySweeper = () =>
    new Sweeper(
      prisma,
      {} as BossService,
      router,
      app.get(CaseTransitionsService),
    );

  it('link rotation past the expiry is 409 and changes nothing', async () => {
    const { id, decisionId, oldHash } = await sentLink(
      new Date(Date.now() - 1_000),
    );

    await post(id, 'link').expect(409);

    const d = await prisma.decision.findUniqueOrThrow({
      where: { id: decisionId },
    });
    expect(d.status).toBe(DecisionStatus.SENT);
    expect(d.tokenHash).toBe(oldHash);
  });

  it('link rotation waits for an expiry that holds the case lock', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const { id, decisionId, oldHash } = await sentLink(expiresAt);
    const transitions = app.get(CaseTransitionsService);
    const transitionWith = transitions.transitionWith.bind(transitions);
    let rotation: Promise<request.Response> | undefined;
    // The sweep has read the decision under the lock and is about to expire
    // it when the technician asks for a new link.
    vi.spyOn(transitions, 'transitionWith').mockImplementationOnce(
      (caseId, actor, plan, options) =>
        transitionWith(
          caseId,
          actor,
          async (tx, c) => {
            const planned = await plan(tx, c);
            rotation = post(id, 'link').then((r) => r);
            await new Promise((r) => setTimeout(r, 300));
            return planned;
          },
          options,
        ),
    );

    await expect(
      expirySweeper().expireDecisions(new Date(expiresAt.getTime() + 1_000)),
    ).resolves.toBe(1);

    expect((await rotation!).status).toBe(409);
    const d = await prisma.decision.findUniqueOrThrow({
      where: { id: decisionId },
    });
    expect(d.status).toBe(DecisionStatus.EXPIRED);
    expect(d.tokenHash).toBe(oldHash);
    expect((await load(id)).status).toBe(CaseStatus.FOLLOW_UP);
  });

  it('expiry waits for a link rotation that holds the case lock', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    const { id, decisionId } = await sentLink(expiresAt);
    const transitions = app.get(CaseTransitionsService);
    const lockCase = transitions.lockCase.bind(transitions);
    let expiry: Promise<number> | undefined;
    // The rotation holds the lock when the sweep, which has already read the
    // decision as due, tries to expire it.
    vi.spyOn(transitions, 'lockCase').mockImplementationOnce(
      async (tx, caseId) => {
        await lockCase(tx, caseId);
        expiry = expirySweeper().expireDecisions(
          new Date(expiresAt.getTime() + 1_000),
        );
        await new Promise((r) => setTimeout(r, 300));
      },
    );

    const res = await post(id, 'link').expect(200);

    await expect(expiry!).resolves.toBe(0);
    const token = (res.body.dentistUrl as string).split('/d/')[1];
    const d = await prisma.decision.findUniqueOrThrow({
      where: { id: decisionId },
    });
    expect(d.status).toBe(DecisionStatus.SENT);
    expect(d.tokenHash).toBe(hashToken(token));
    expect(d.tokenExpiresAt!.toISOString()).toBe(res.body.expiresAt);
    expect((await load(id)).status).toBe(CaseStatus.AWAITING_DECISION);
  });

  it('link rotation and expiry at once: one of them wins cleanly', async () => {
    for (let i = 0; i < 5; i++) {
      const expiresAt = new Date(Date.now() + 60_000);
      const { id, decisionId, oldHash } = await sentLink(expiresAt);

      const [res, expired] = await Promise.all([
        post(id, 'link'),
        expirySweeper().expireDecisions(new Date(expiresAt.getTime() + 1_000)),
      ]);

      const d = await prisma.decision.findUniqueOrThrow({
        where: { id: decisionId },
      });
      const c = await load(id);
      if (res.status === 200) {
        expect(expired).toBe(0);
        const token = (res.body.dentistUrl as string).split('/d/')[1];
        expect(d.status).toBe(DecisionStatus.SENT);
        expect(d.tokenHash).toBe(hashToken(token));
        expect(c.status).toBe(CaseStatus.AWAITING_DECISION);
      } else {
        expect(res.status).toBe(409);
        expect(expired).toBe(1);
        expect(d.status).toBe(DecisionStatus.EXPIRED);
        expect(d.tokenHash).toBe(oldHash);
        expect(c.status).toBe(CaseStatus.FOLLOW_UP);
      }
      expect(verifyChain(c.events).valid).toBe(true);
    }
  });

  it('auto-sent is paged newest first with a total', async () => {
    const first = await flagged('storyline');
    await expect(router.route(first)).resolves.toBe('auto');
    const second = await flagged('storyline');
    await expect(router.route(second)).resolves.toBe('auto');
    const third = await flagged('storyline');
    await expect(router.route(third)).resolves.toBe('auto');
    // A technician send is not in the list.
    const { id } = await reviewable();
    await post(id, 'send', sendBody()).expect(200);

    const res = await http().get('/decisions/auto-sent?pageSize=2').expect(200);

    expect(res.body).toMatchObject({ total: 3, page: 1, pageSize: 2 });
    const caseIds = (body: { items: { caseId: string }[] }) =>
      body.items.map((r) => r.caseId);
    expect(caseIds(res.body)).toEqual([third, second]);
    expect(res.body.items[0]).toMatchObject({
      toothFdi: 36,
      policyNumber: 3,
      status: 'SENT',
      choice: null,
      synthetic: false,
    });
    expect(typeof res.body.items[0].doctorName).toBe('string');
    expect(typeof res.body.items[0].sentAt).toBe('string');
    const page2 = await http()
      .get('/decisions/auto-sent?page=2&pageSize=2')
      .expect(200);
    expect(caseIds(page2.body)).toEqual([first]);
    expect(page2.body).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    // Twenty a page by default.
    const all = await http().get('/decisions/auto-sent').expect(200);
    expect(all.body).toMatchObject({ total: 3, page: 1, pageSize: 20 });
    expect(caseIds(all.body)).toEqual([third, second, first]);
    const detail = await http().get(`/cases/${first}`).expect(200);
    expect(detail.body.decision.policy).toMatchObject({ number: 3 });
    expect(detail.body.approvalMode).toBe('AUTO_POLICY');
  });

  it('a page past the end is empty with the true total', async () => {
    const one = await flagged('storyline');
    await expect(router.route(one)).resolves.toBe('auto');

    const res = await http()
      .get('/decisions/auto-sent?page=3&pageSize=1')
      .expect(200);

    expect(res.body).toEqual({ items: [], total: 1, page: 3, pageSize: 1 });
  });

  it('page 0 and pageSize 101 are 400', async () => {
    await http().get('/decisions/auto-sent?page=0').expect(400);
    await http().get('/decisions/auto-sent?pageSize=101').expect(400);
    await http().get('/decisions/auto-sent?page=1&page=2').expect(400);
  });
});
