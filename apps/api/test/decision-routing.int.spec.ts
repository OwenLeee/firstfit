import type { components } from '@firstfit/contracts/engine';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { verifyChain } from '../src/cases/case-hash.js';
import { verifyCaseLog } from '../src/cases/case-log.js';
import { computeDecisionHash } from '../src/decisions/decision-hash.js';
import { DraftWorker } from '../src/decisions/draft.worker.js';
import { DecisionsModule } from '../src/decisions/decisions.module.js';
import {
  ApprovalMode,
  CaseStatus,
  DecisionStatus,
  FieldSource,
  Material,
} from '../src/generated/prisma/enums.js';
import { BossService } from '../src/jobs/boss.service.js';
import { QUEUES } from '../src/jobs/queues.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  DECISION_ROUTER,
  type DecisionRouter,
} from '../src/qc/decision-router.js';
import { engineError } from '../src/qc/engine-error.js';
import { EngineClient } from '../src/qc/engine.client.js';
import {
  REFERENCE_IDS,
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
type DraftRequest = components['schemas']['DraftRequest'];

function message(subject = 'Tooth 36: your choice'): DecisionDraft {
  return {
    subject,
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
}

function draftResponse(): DraftResponse {
  return {
    draft: message('Tooth 36: drafted'),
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

// The real DecisionsModule (router, draft worker, policies controller) on the
// test database. The engine is a stub and jobs are captured by `send`; each
// test runs the draft job itself. Cases reach QC_FLAGGED through the QC
// services with a stub router, then the real router is called.
describe('Decision routing (integration)', () => {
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
      imports: [DecisionsModule],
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
      message: message(),
      guardrail: { passed: true, violations: [] },
    });
    engine.draftMessage.mockReset().mockResolvedValue(draftResponse());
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
  const draftJobs = () =>
    send.mock.calls.filter(([queue]) => queue === QUEUES.messageDraft);

  /** "#36 FCZ" read from the notes, 0.6 mm against zirconia's 1.0 mm: MEDIUM. */
  async function flaggedStoryline(): Promise<string> {
    const { id, qcRunId } = await startedCase(prisma, h);
    h.clearance.mockResolvedValue(clearanceResponse(0.6));
    h.rxExtract.mockResolvedValue(storylineRx());
    await h.qcWorker.handle(id, qcRunId);
    await h.rxWorker.handle(id);
    expect((await load(id)).status).toBe(CaseStatus.QC_FLAGGED);
    return id;
  }

  /** Structured zirconia vs "emax" in the notes, flagged below both thresholds. */
  async function flaggedConflict(): Promise<string> {
    const { id, qcRunId } = await startedCase(prisma, h, {
      rxStructured: { material: 'zirconia' },
      rxNotes: '#36 emax crown, A2',
    });
    h.clearance.mockResolvedValue(clearanceResponse(0.6));
    h.rxExtract.mockResolvedValue(conflictRx());
    await h.qcWorker.handle(id, qcRunId);
    await h.rxWorker.handle(id);
    expect((await load(id)).status).toBe(CaseStatus.QC_FLAGGED);
    return id;
  }

  /** A review decision drafted by the worker; returns its id. */
  async function routedToReview(id: string, reason: string): Promise<string> {
    await expect(router.route(id)).resolves.toBe('review');
    const c = await load(id);
    expect(c.status).toBe(CaseStatus.PENDING_REVIEW);
    expect(c.decisions).toHaveLength(1);
    const [d] = c.decisions;
    expect(d.status).toBe(DecisionStatus.DRAFTING);
    expect(d.approvalMode).toBe(ApprovalMode.TECHNICIAN);
    expect(c.events.at(-1)!.payload).toEqual({ decision_id: d.id, reason });
    expect(send).toHaveBeenCalledWith(
      QUEUES.messageDraft,
      { decisionId: d.id },
      { singletonKey: d.id },
    );
    return d.id;
  }

  it('storyline auto-send', async () => {
    const id = await flaggedStoryline();

    await expect(router.route(id)).resolves.toBe('auto');

    const c = await load(id);
    expect(c.status).toBe(CaseStatus.AWAITING_DECISION);
    expect(c.notifiedAt).not.toBeNull();
    expect(c.decisions).toHaveLength(1);
    const [d] = c.decisions;
    expect(d.status).toBe(DecisionStatus.SENT);
    expect(d.approvalMode).toBe(ApprovalMode.AUTO_POLICY);
    expect(d.policyId).toBe(REFERENCE_IDS.policy3);
    expect(d.templateId).toBe('clearance-below-threshold');
    expect(d.templateVersion).toBe(1);
    expect(d.finalMessage).toEqual(message());
    expect(d.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(d.tokenExpiresAt!.getTime() - c.notifiedAt!.getTime()).toBe(
      24 * 3600_000,
    );
    expect(d.findingIds).toHaveLength(1);

    const event = c.events.at(-1)!;
    expect(event.fromStatus).toBe(CaseStatus.QC_FLAGGED);
    expect(event.toStatus).toBe(CaseStatus.AWAITING_DECISION);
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
    expect(d.sentAt!.getTime()).toBe(c.notifiedAt!.getTime());
    expect(d.hash).toBe(hash);
    expect(event.payload).toEqual({
      decision_id: d.id,
      decision_hash: hash,
      approval_mode: 'auto_policy',
      policy_id: REFERENCE_IDS.policy3,
      policy_number: 3,
      template_id: 'clearance-below-threshold',
      template_version: 1,
    });
    expect(verifyChain(c.events).valid).toBe(true);
    expect(
      verifyCaseLog(c.events, c.status, [{ ...d, sentAt: d.sentAt! }]),
    ).toEqual({ valid: true, brokenAtSeq: null });

    // The approved template is rendered for the one clearance finding.
    expect(engine.renderMessage).toHaveBeenCalledWith({
      template_id: 'clearance-below-threshold',
      version: 1,
      language: 'en',
      finding_id: d.findingIds[0],
      values: {
        tooth_fdi: 36,
        measured_mm: 0.6,
        threshold_mm: 1.0,
        material: 'zirconia',
      },
    });
    expect(draftJobs()).toHaveLength(0);
  });

  it('route twice records one decision', async () => {
    const id = await flaggedStoryline();

    const results = await Promise.all([router.route(id), router.route(id)]);

    expect(results.sort()).toEqual(['auto', 'skipped']);
    const c = await load(id);
    expect(c.decisions).toHaveLength(1);
    expect(
      c.events.filter((e) => e.fromStatus === CaseStatus.QC_FLAGGED),
    ).toHaveLength(1);
    await expect(router.route(id)).resolves.toBe('skipped');
  });

  it('skips a case that is not flagged', async () => {
    const { id } = await startedCase(prisma, h);

    await expect(router.route(id)).resolves.toBe('skipped');

    expect((await load(id)).decisions).toHaveLength(0);
    expect(engine.renderMessage).not.toHaveBeenCalled();
  });

  it('rx conflict goes to review with a draft', async () => {
    const id = await flaggedConflict();

    const decisionId = await routedToReview(id, 'rx_issue');
    expect(engine.renderMessage).not.toHaveBeenCalled();

    await expect(drafts.handle(decisionId)).resolves.toBe('drafted');

    const d = await prisma.decision.findUniqueOrThrow({
      where: { id: decisionId },
    });
    expect(d.status).toBe(DecisionStatus.DRAFT_READY);
    expect((d.aiDraft as DraftResponse).source).toBe('llm');
    expect(d.draftError).toBeNull();
    const req = engine.draftMessage.mock.calls[0][0] as DraftRequest;
    expect(req.language).toBe('en');
    expect(req.findings.map((f) => f.type).sort()).toEqual([
      'clearance',
      'rx_conflict',
    ]);
    // Already drafted: a duplicate job does nothing.
    await expect(drafts.handle(decisionId)).resolves.toBe('skipped');
    expect(engine.draftMessage).toHaveBeenCalledTimes(1);
  });

  it('policy disabled routes to review', async () => {
    const id = await flaggedStoryline();
    // The lab switches policy #3 off after the case was flagged.
    const res = await http()
      .patch(`/policies/${REFERENCE_IDS.policy3}`)
      .send({ enabled: false })
      .expect(200);
    expect(res.body).toMatchObject({ number: 3, enabled: false });

    await routedToReview(id, 'policy_disabled');
    expect(engine.renderMessage).not.toHaveBeenCalled();

    await http()
      .patch(`/policies/${REFERENCE_IDS.policy3}`)
      .send({ enabled: true })
      .expect(200);
  });

  it('policy switched off while the template renders routes to review', async () => {
    const id = await flaggedStoryline();
    engine.renderMessage.mockImplementation(async () => {
      await prisma.autoSendPolicy.update({
        where: { id: REFERENCE_IDS.policy3 },
        data: { enabled: false },
      });
      return {
        message: message(),
        guardrail: { passed: true, violations: [] },
      };
    });

    await routedToReview(id, 'policy_disabled');
  });

  it('template failing the guardrail routes to review', async () => {
    const id = await flaggedStoryline();
    engine.renderMessage.mockResolvedValue({
      message: message(),
      guardrail: { passed: false, violations: ['missing citation'] },
    });

    await routedToReview(id, 'template_failed_guardrail');
  });

  it('template that cannot be rendered (engine down) routes to review', async () => {
    const id = await flaggedStoryline();
    engine.renderMessage.mockRejectedValue(new Error('engine down'));

    // An outage, not a content failure.
    await routedToReview(id, 'template_unavailable');
  });

  it('a doctor who prefers a call goes to review', async () => {
    await prisma.doctor.update({
      where: { id: REFERENCE_IDS.doctorLee },
      data: { prefersCall: true },
    });
    try {
      const id = await flaggedStoryline();
      await routedToReview(id, 'doctor_prefers_call');
    } finally {
      await prisma.doctor.update({
        where: { id: REFERENCE_IDS.doctorLee },
        data: { prefersCall: false },
      });
    }
  });

  it('draft for a technician-confirmed case leaves out the material issue', async () => {
    // Conflict measured at 1.2 mm: clears zirconia, so the material decides.
    const { id, qcRunId } = await startedCase(prisma, h, {
      rxStructured: { material: 'zirconia' },
      rxNotes: '#36 emax crown, A2',
    });
    h.clearance.mockResolvedValue(clearanceResponse(1.2));
    h.rxExtract.mockResolvedValue(conflictRx());
    await h.qcWorker.handle(id, qcRunId);
    await h.rxWorker.handle(id);
    expect((await load(id)).status).toBe(CaseStatus.RX_REVIEW);
    await h.decider.confirmRx(id, {
      fields: { material: Material.LITHIUM_DISILICATE },
      confirmedBy: 'tech',
    });
    const confirmed = await load(id);
    expect(confirmed.status).toBe(CaseStatus.QC_FLAGGED);
    expect(confirmed.materialSource).toBe(FieldSource.TECHNICIAN);

    const decisionId = await routedToReview(id, 'no_policy');
    await drafts.handle(decisionId);

    const req = engine.draftMessage.mock.calls[0][0] as DraftRequest;
    expect(req.findings).toHaveLength(1);
    expect(req.findings[0]).toMatchObject({
      type: 'clearance',
      tooth_fdi: 36,
      measured_mm: 1.2,
      threshold_mm: 1.5,
      material: 'lithium_disilicate',
    });
    expect(req.findings.some((f) => f.type.startsWith('rx_'))).toBe(false);
  });

  it('draft final failure is logged by class only, not its message', async () => {
    const id = await flaggedConflict();
    const decisionId = await routedToReview(id, 'rx_issue');
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    engine.draftMessage.mockRejectedValue(new Error('down secret-marker-7f3a'));

    await expect(
      drafts.processJob({ data: { decisionId }, retryCount: 2, retryLimit: 2 }),
    ).rejects.toThrow('secret-marker-7f3a');

    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain(`decision ${decisionId} failed for good`);
    expect(logged).not.toContain('secret-marker-7f3a');
  });

  it('draft final failure leaves an editable empty draft', async () => {
    const id = await flaggedConflict();
    const decisionId = await routedToReview(id, 'rx_issue');
    engine.draftMessage.mockRejectedValue(new Error('engine down'));
    const job = (retryCount: number) => ({
      data: { decisionId },
      retryCount,
      retryLimit: 2,
    });

    // An earlier attempt fails and leaves the decision drafting.
    await expect(drafts.processJob(job(0))).rejects.toThrow('engine down');
    expect(
      (await prisma.decision.findUniqueOrThrow({ where: { id: decisionId } }))
        .status,
    ).toBe(DecisionStatus.DRAFTING);

    await expect(drafts.processJob(job(2))).rejects.toThrow('engine down');

    const d = await prisma.decision.findUniqueOrThrow({
      where: { id: decisionId },
    });
    expect(d.status).toBe(DecisionStatus.DRAFT_READY);
    expect(d.aiDraft).toBeNull();
    expect(d.draftError).toBe('draft service unavailable');
  });

  it('a draft engine 4xx leaves an editable empty draft without a retry', async () => {
    const id = await flaggedConflict();
    const decisionId = await routedToReview(id, 'rx_issue');
    engine.draftMessage.mockRejectedValue(
      engineError('/v1/messages/draft', 422, undefined),
    );

    await expect(
      drafts.processJob({ data: { decisionId }, retryCount: 0, retryLimit: 2 }),
    ).resolves.toBe('failed');

    expect(engine.draftMessage).toHaveBeenCalledTimes(1);
    const d = await prisma.decision.findUniqueOrThrow({
      where: { id: decisionId },
    });
    expect(d.status).toBe(DecisionStatus.DRAFT_READY);
    expect(d.aiDraft).toBeNull();
    expect(d.draftError).toBe('draft service unavailable');
  });

  it('a draft engine 503 is retried and leaves the decision drafting', async () => {
    const id = await flaggedConflict();
    const decisionId = await routedToReview(id, 'rx_issue');
    engine.draftMessage.mockRejectedValue(
      engineError('/v1/messages/draft', 503, undefined),
    );

    await expect(
      drafts.processJob({ data: { decisionId }, retryCount: 0, retryLimit: 2 }),
    ).rejects.toThrow('HTTP 503');

    expect(
      (await prisma.decision.findUniqueOrThrow({ where: { id: decisionId } }))
        .status,
    ).toBe(DecisionStatus.DRAFTING);
  });

  it('lists policies and validates the kill switch', async () => {
    const list = await http().get('/policies').expect(200);
    expect(list.body).toEqual([
      expect.objectContaining({
        id: REFERENCE_IDS.policy3,
        number: 3,
        enabled: true,
        findingType: 'CLEARANCE',
        material: 'ZIRCONIA',
        maxSeverity: 'HIGH',
        templateId: 'clearance-below-threshold',
        templateVersion: 1,
        language: 'en',
      }),
    ]);

    await http()
      .patch(`/policies/${REFERENCE_IDS.policy3}`)
      .send({ enabled: 'no' })
      .expect(400);
    await http()
      .patch('/policies/00000000-0000-4000-8000-000000000000')
      .send({ enabled: false })
      .expect(404);
  });
});
