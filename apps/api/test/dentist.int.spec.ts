import { randomBytes, randomUUID } from 'node:crypto';
import {
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { CaseTransitionsService } from '../src/cases/case-transitions.service.js';
import { verifyChain } from '../src/cases/case-hash.js';
import { config } from '../src/config.js';
import {
  CaseStatus,
  DecisionStatus,
  GuaranteeStatus,
  QcFindingType,
} from '../src/generated/prisma/enums.js';
import { IntakeWorker } from '../src/intake/intake.worker.js';
import { SCENARIOS } from '../src/intake/scenarios.js';
import { BossService } from '../src/jobs/boss.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  DECISION_ROUTER,
  type DecisionRouter,
} from '../src/qc/decision-router.js';
import { EngineClient } from '../src/qc/engine.client.js';
import {
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import {
  clearanceResponse,
  harness,
  type Harness,
  ROI,
  startedCase,
  STORYLINE_NOTES,
  storylineRx,
} from './rx-fixtures.js';

const NOT_VALID = { message: 'This link is not valid.' };
const EXPIRED = { message: 'This link has expired. The lab will contact you.' };

const MESSAGE = {
  subject: 'Tooth 36: occlusal clearance',
  body: 'The scan for tooth 36 shows 0.60 mm of occlusal clearance.',
  cited_findings: [],
  options: [
    { key: 'rescan', label: 'Rescan now', consequence: 'Date unchanged.' },
    {
      key: 'proceed',
      label: 'Proceed as is',
      consequence: 'The clearance guarantee does not apply to tooth 36.',
    },
    { key: 'call_me', label: 'Call me', consequence: 'We call you today.' },
  ],
};

const VIEW_KEYS = [
  'caseRef',
  'decision',
  'doctorName',
  'expiresAt',
  'heatmapUrl',
  'labName',
  'message',
  'minClearanceMm',
  'minPoint',
  'opposingUrl',
  'roi',
  'state',
  'thresholdMm',
  'toothFdi',
];

/** What a resolved link keeps: no message and none of the scan. */
const SCAN_KEYS = [
  'message',
  'roi',
  'heatmapUrl',
  'opposingUrl',
  'minPoint',
  'minClearanceMm',
  'thresholdMm',
];
const RESOLVED_KEYS = VIEW_KEYS.filter((k) => !SCAN_KEYS.includes(k));

const s3 = config.s3;
const s3Client = new S3Client({
  endpoint: s3.endpoint,
  region: 'us-east-1',
  forcePathStyle: true,
  credentials: { accessKeyId: s3.accessKey, secretAccessKey: s3.secretKey },
});

// The whole app on the test database with a stub engine and job queue. Cases
// are flagged through the QC services and auto-sent by the real router; the
// lab's link rotation hands the test a raw token.
describe('Dentist decision page (integration)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let router: DecisionRouter;
  let h: Harness;
  const keys: string[] = [];
  const send = vi.fn();
  const engine = {
    clearance: vi.fn(),
    rxExtract: vi.fn(),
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
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    prisma = app.get(PrismaService);
    router = app.get(DECISION_ROUTER);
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
      message: MESSAGE,
      guardrail: { passed: true, violations: [] },
    });
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    const files = await prisma.caseFile.findMany({
      where: { storageKey: { startsWith: 'cases/' } },
      select: { storageKey: true },
    });
    // Rescan copies land under cases/; the first scan's keys were never uploaded.
    for (const k of [...keys.splice(0), ...files.map((f) => f.storageKey)]) {
      await s3Client.send(
        new DeleteObjectCommand({ Bucket: s3.bucket, Key: k }),
      );
    }
  });

  const http = () => request(app.getHttpServer());
  const view = (token: string) => http().get(`/d/${token}`);
  const decide = (
    token: string,
    choice: string,
    decidedBy: string = 'DENTIST',
  ) => http().post(`/d/${token}/decision`).send({ choice, decidedBy });
  const relink = async (id: string): Promise<string> => {
    const res = await http()
      .post(`/cases/${id}/decision-request/link`)
      .expect(200);
    return (res.body.dentistUrl as string).split('/d/')[1]!;
  };
  const load = (id: string) =>
    prisma.case.findUniqueOrThrow({
      where: { id },
      include: { events: { orderBy: { seq: 'asc' } }, decisions: true },
    });

  /** A storyline case auto-sent at 0.60 mm; returns its id and a live token. */
  async function sentCase(): Promise<{ id: string; token: string }> {
    const { id, qcRunId } = await startedCase(prisma, h);
    h.clearance.mockResolvedValue(clearanceResponse(0.6));
    h.rxExtract.mockResolvedValue(storylineRx());
    await h.qcWorker.handle(id, qcRunId);
    await h.rxWorker.handle(id);
    await expect(router.route(id)).resolves.toBe('auto');
    return { id, token: await relink(id) };
  }

  async function expire(id: string): Promise<void> {
    await prisma.decision.updateMany({
      where: { caseId: id },
      data: { tokenExpiresAt: new Date(Date.now() - 1_000) },
    });
  }

  it('view shows message, pin and threshold', async () => {
    const { id, token } = await sentCase();

    const res = await view(token).expect(200);

    expect(Object.keys(res.body).sort()).toEqual(VIEW_KEYS);
    const d = (await load(id)).decisions[0]!;
    expect(res.body).toMatchObject({
      caseRef: id.slice(0, 8),
      toothFdi: 36,
      doctorName: 'Dr. A. Lee',
      labName: 'Harbour Dental Lab',
      message: MESSAGE,
      roi: ROI,
      minPoint: [12, 0.5, 8],
      minClearanceMm: 0.6,
      thresholdMm: 1.0,
      state: 'awaiting',
      decision: null,
      expiresAt: d.tokenExpiresAt!.toISOString(),
    });
    expect(res.body.heatmapUrl).toContain(`qc/${'a'.repeat(64)}.glb`);
    expect(res.body.opposingUrl).toContain(`cases/${id}/opposing.stl`);
    // Only the short reference; the presigned storage URLs carry object keys.
    const { heatmapUrl: _h, opposingUrl: _o, ...rest } = res.body;
    expect(JSON.stringify(rest)).not.toContain(id);
  });

  it('view comes from the run the dentist was asked about', async () => {
    const { id, token } = await sentCase();
    // A later run with other numbers must not leak into the old request.
    await prisma.qcRun.create({
      data: {
        caseId: id,
        attempt: 2,
        prepFileId: randomUUID(),
        opposingFileId: randomUUID(),
        minClearanceMm: 1.5,
        minPoint: [1, 2, 3],
      },
    });

    const res = await view(token).expect(200);

    expect(res.body).toMatchObject({
      minClearanceMm: 0.6,
      minPoint: [12, 0.5, 8],
    });
  });

  it('unknown token is 404 with the generic message', async () => {
    await sentCase();
    const made_up = randomBytes(32).toString('base64url');

    const get = await view(made_up).expect(404);
    const post = await decide(made_up, 'RESCAN').expect(404);

    expect(get.body).toEqual(NOT_VALID);
    expect(post.body).toEqual(NOT_VALID);
    await view('x').expect(404);
  });

  it('rotated token is 404', async () => {
    const { id, token } = await sentCase();
    const fresh = await relink(id);

    const get = await view(token).expect(404);
    const post = await decide(token, 'PROCEED').expect(404);

    expect(get.body).toEqual(NOT_VALID);
    expect(post.body).toEqual(NOT_VALID);
    expect((await load(id)).status).toBe(CaseStatus.AWAITING_DECISION);
    await view(fresh).expect(200);
  });

  it('expired token is 410', async () => {
    const { id, token } = await sentCase();
    await expire(id);
    const before = await load(id);

    const get = await view(token).expect(410);
    const post = await decide(token, 'RESCAN').expect(410);

    expect(get.body).toEqual(EXPIRED);
    expect(post.body).toEqual(EXPIRED);
    const after = await load(id);
    expect(after.status).toBe(CaseStatus.AWAITING_DECISION);
    expect(after.events).toHaveLength(before.events.length);
    expect(after.decisions[0]!.status).toBe(DecisionStatus.SENT);
  });

  it('expired decided link is 410 and names the recorded choice', async () => {
    const { id, token } = await sentCase();
    await decide(token, 'CALL_ME').expect(200);
    await expire(id);

    // Not "the lab will contact you": the dentist already answered.
    const recorded = {
      message: 'This link has expired. Your answer was recorded: Call me.',
    };
    expect((await view(token).expect(410)).body).toEqual(recorded);
    expect((await decide(token, 'RESCAN').expect(410)).body).toEqual(recorded);
  });

  it('a message stored with other labels shows the fixed labels', async () => {
    const { id, token } = await sentCase();
    await prisma.decision.updateMany({
      where: { caseId: id },
      data: {
        finalMessage: {
          ...MESSAGE,
          options: [
            { key: 'rescan', label: 'Rescan', consequence: 'Date unchanged.' },
            {
              key: 'proceed',
              label: 'Go ahead with this scan',
              consequence:
                'The clearance guarantee does not apply to tooth 36.',
            },
            {
              key: 'call_me',
              label: 'Ring me',
              consequence: 'We call you today.',
            },
          ],
        },
      },
    });

    const res = await view(token).expect(200);
    expect(res.body.message.options).toEqual(MESSAGE.options);

    await decide(token, 'CALL_ME').expect(200);
    await expire(id);
    expect((await view(token).expect(410)).body).toEqual({
      message: 'This link has expired. Your answer was recorded: Call me.',
    });
  });

  it('rescan moves the case to ON_HOLD', async () => {
    const { id, token } = await sentCase();

    const res = await decide(token, 'RESCAN').expect(200);

    expect(res.body).toMatchObject({
      state: 'decided',
      decision: { choice: 'RESCAN', decidedBy: 'DENTIST' },
    });
    const c = await load(id);
    expect(c.status).toBe(CaseStatus.ON_HOLD);
    expect(c.decidedAt).not.toBeNull();
    expect(c.guaranteeStatus).toBe(GuaranteeStatus.NOT_APPLICABLE);
    const d = c.decisions[0]!;
    expect(d.status).toBe(DecisionStatus.DECIDED);
    expect(d.tokenConsumedAt).not.toBeNull();
    expect(d.decidedAt!.toISOString()).toBe(res.body.decision.decidedAt);
    const event = c.events.at(-1)!;
    expect(event.fromStatus).toBe(CaseStatus.AWAITING_DECISION);
    expect(event.actor).toBe('dentist');
    expect(event.payload).toEqual({
      decision_id: d.id,
      choice: 'RESCAN',
      decided_by: 'DENTIST',
    });
    expect(verifyChain(c.events).valid).toBe(true);
  });

  it('proceed excludes the clearance finding from the guarantee', async () => {
    const { id, token } = await sentCase();

    await decide(token, 'PROCEED').expect(200);

    const c = await load(id);
    const finding = await prisma.qcFinding.findFirstOrThrow({
      where: { caseId: id, type: QcFindingType.CLEARANCE },
    });
    expect(c.status).toBe(CaseStatus.READY_FOR_DESIGN);
    expect(c.guaranteeStatus).toBe(GuaranteeStatus.EXCLUDED);
    expect(c.guaranteeExcludedFindingId).toBe(finding.id);
  });

  it('call me moves to FOLLOW_UP', async () => {
    const { id, token } = await sentCase();

    await decide(token, 'CALL_ME').expect(200);

    const c = await load(id);
    expect(c.status).toBe(CaseStatus.FOLLOW_UP);
    expect(c.guaranteeStatus).toBe(GuaranteeStatus.NOT_APPLICABLE);
    expect(c.decisions[0]!.choice).toBe('CALL_ME');
  });

  it('decided_by is recorded', async () => {
    const { id, token } = await sentCase();

    await decide(token, 'PROCEED', 'ASSISTANT').expect(200);

    const c = await load(id);
    expect(c.decisions[0]!.decidedBy).toBe('ASSISTANT');
    expect(c.events.at(-1)!.actor).toBe('assistant');
    expect(c.events.at(-1)!.payload).toMatchObject({
      decided_by: 'ASSISTANT',
    });
  });

  it('rejects a malformed decision', async () => {
    const { id, token } = await sentCase();

    await decide(token, 'MAYBE').expect(400);
    await decide(token, 'RESCAN', 'NURSE').expect(400);
    await http().post(`/d/${token}/decision`).send({}).expect(400);

    expect((await load(id)).status).toBe(CaseStatus.AWAITING_DECISION);
  });

  it('rejects a choice the message did not offer', async () => {
    engine.renderMessage.mockResolvedValue({
      message: { ...MESSAGE, options: MESSAGE.options.slice(0, 2) },
      guardrail: { passed: true, violations: [] },
    });
    const { id, token } = await sentCase();

    await decide(token, 'CALL_ME').expect(400);

    expect((await load(id)).status).toBe(CaseStatus.AWAITING_DECISION);
    await decide(token, 'PROCEED').expect(200);
  });

  it('double tap records one decision', async () => {
    const { id, token } = await sentCase();

    const results = await Promise.all([
      decide(token, 'RESCAN'),
      decide(token, 'PROCEED'),
    ]);

    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    const won = results.find((r) => r.status === 200)!;
    const lost = results.find((r) => r.status === 409)!;
    // The loser is shown the choice that was recorded, not its own.
    expect(lost.body).toMatchObject({
      state: 'decided',
      decision: won.body.decision,
    });
    const c = await load(id);
    expect(
      c.decisions.filter((d) => d.status === DecisionStatus.DECIDED),
    ).toHaveLength(1);
    expect(
      c.events.filter((e) => e.fromStatus === CaseStatus.AWAITING_DECISION),
    ).toHaveLength(1);
    expect(c.decisions[0]!.choice).toBe(won.body.decision.choice);
    // A later tap on the same unexpired link is 409 too.
    await decide(token, 'CALL_ME').expect(409);
  });

  it('decided link shows the choice on GET', async () => {
    const { token } = await sentCase();
    const decided = await decide(token, 'PROCEED', 'ASSISTANT').expect(200);

    const res = await view(token).expect(200);

    expect(res.body).toEqual(
      expect.objectContaining({
        state: 'decided',
        decision: {
          choice: 'PROCEED',
          label: 'Proceed as is',
          decidedBy: 'ASSISTANT',
          decidedAt: decided.body.decision.decidedAt,
        },
      }),
    );
  });

  /** Files a rescan for a case and runs its QC at the given clearance. */
  async function rescanWith(id: string, clearanceMm: number): Promise<string> {
    const run2 = await rescanIn(id);
    h.clearance.mockResolvedValue(clearanceResponse(clearanceMm));
    await expect(h.qcWorker.handle(id, run2)).resolves.toBe('recorded');
    return run2;
  }

  /** Files a rescan and takes it in; its QC has not run yet. */
  async function rescanIn(id: string): Promise<string> {
    const sub = await http()
      .post('/intake/simulate/rescan')
      .send({ caseId: id })
      .expect(202);
    await prisma.intakeSubmission.update({
      where: { id: sub.body.submissionId },
      data: { rawPayload: { meshPrefix: await uploadMeshes() } },
    });
    await expect(
      app.get(IntakeWorker).handle(sub.body.submissionId),
    ).resolves.toBe('processed');
    const run2 = await prisma.qcRun.findFirstOrThrow({
      where: { caseId: id, attempt: 2 },
    });
    return run2.id;
  }

  it('rescan then passing QC sets ELIGIBLE', async () => {
    const { id, token } = await sentCase();
    await decide(token, 'RESCAN').expect(200);

    await rescanWith(id, 1.202);

    const c = await load(id);
    expect(c.status).toBe(CaseStatus.QC_PASSED);
    expect(c.guaranteeStatus).toBe(GuaranteeStatus.ELIGIBLE);
    expect(verifyChain(c.events).valid).toBe(true);
  });

  it('a decided rescan link is resolved once the rescan passed, with no scan data', async () => {
    const { id, token } = await sentCase();
    await decide(token, 'RESCAN').expect(200);
    await rescanWith(id, 1.202);

    const res = await view(token).expect(200);
    expect(Object.keys(res.body).sort()).toEqual(RESOLVED_KEYS);
    expect(res.body).toMatchObject({
      caseRef: id.slice(0, 8),
      state: 'resolved',
      decision: { choice: 'RESCAN', label: 'Rescan now' },
    });
    for (const key of SCAN_KEYS) expect(res.body).not.toHaveProperty(key);
    // A second tap on the old link still gets 409 with the same minimal body.
    const post = await decide(token, 'PROCEED').expect(409);
    expect(Object.keys(post.body).sort()).toEqual(RESOLVED_KEYS);
    expect(post.body.state).toBe('resolved');
    for (const key of SCAN_KEYS) expect(post.body).not.toHaveProperty(key);
  });

  it('a resolved link stays resolved after the case moves on', async () => {
    const { id, token } = await sentCase();
    await decide(token, 'RESCAN').expect(200);
    await rescanWith(id, 1.202);
    await prisma.case.update({
      where: { id },
      data: { status: CaseStatus.READY_FOR_DESIGN },
    });

    expect((await view(token).expect(200)).body.state).toBe('resolved');
  });

  /** A decided rescan link whose rescan was flagged: nothing of the old scan. */
  function expectRescanReceived(body: Record<string, unknown>, id: string) {
    expect(Object.keys(body).sort()).toEqual(RESOLVED_KEYS);
    expect(body).toMatchObject({
      caseRef: id.slice(0, 8),
      state: 'rescan_received',
      decision: { choice: 'RESCAN', label: 'Rescan now' },
    });
    for (const key of SCAN_KEYS) expect(body).not.toHaveProperty(key);
  }

  it('a decided rescan link says the rescan is with the lab while the new decision is not sent', async () => {
    const { id, token } = await sentCase();
    await decide(token, 'RESCAN').expect(200);
    await rescanWith(id, 0.5);

    expect((await load(id)).status).toBe(CaseStatus.QC_FLAGGED);
    expectRescanReceived((await view(token).expect(200)).body, id);
    const post = await decide(token, 'PROCEED').expect(409);
    expectRescanReceived(post.body, id);
  });

  it('the old link keeps saying so once the new decision is sent', async () => {
    const { id, token } = await sentCase();
    await decide(token, 'RESCAN').expect(200);
    await rescanWith(id, 0.5);
    await expect(router.route(id)).resolves.toBe('auto');
    expect(await prisma.decision.count({ where: { caseId: id } })).toBe(2);
    const fresh = await relink(id);
    expect(fresh).not.toBe(token);

    expectRescanReceived((await view(token).expect(200)).body, id);
    // The new decision has its own link and shows its own message.
    expect((await view(fresh).expect(200)).body.state).toBe('awaiting');
    const post = await decide(token, 'CALL_ME').expect(409);
    expectRescanReceived(post.body, id);
  });

  it('an expired link is 410 when the rescan was flagged', async () => {
    const { id, token } = await sentCase();
    await decide(token, 'RESCAN').expect(200);
    await rescanWith(id, 0.5);
    await expire(id);

    await view(token).expect(410);
    await decide(token, 'RESCAN').expect(410);
  });

  it('a decided rescan link says the rescan is received while its QC runs', async () => {
    const { id, token } = await sentCase();
    await decide(token, 'RESCAN').expect(200);
    await rescanIn(id);

    expect((await load(id)).status).toBe(CaseStatus.QC_RUNNING);
    expectRescanReceived((await view(token).expect(200)).body, id);
    expectRescanReceived((await decide(token, 'PROCEED').expect(409)).body, id);
  });

  it('a decided rescan link says the rescan is received while it waits in RX_REVIEW', async () => {
    const { id, token } = await sentCase();
    await decide(token, 'RESCAN').expect(200);
    await rescanIn(id);
    await app
      .get(CaseTransitionsService)
      .transition(id, CaseStatus.RX_REVIEW, 'system', {});

    expect((await load(id)).status).toBe(CaseStatus.RX_REVIEW);
    expectRescanReceived((await view(token).expect(200)).body, id);
  });

  it('a decided call-me link also says the rescan is received once a later rescan starts', async () => {
    const { id, token } = await sentCase();
    await decide(token, 'CALL_ME').expect(200);
    expect((await view(token).expect(200)).body.state).toBe('decided');
    await app
      .get(CaseTransitionsService)
      .transition(id, CaseStatus.ON_HOLD, 'system', {});
    await rescanIn(id);

    const body = (await view(token).expect(200)).body;
    expect(Object.keys(body).sort()).toEqual(RESOLVED_KEYS);
    expect(body).toMatchObject({
      state: 'rescan_received',
      decision: { choice: 'CALL_ME' },
    });
    for (const key of SCAN_KEYS) expect(body).not.toHaveProperty(key);
  });

  it('a decided rescan link stays decided before the rescan is in', async () => {
    const { token } = await sentCase();
    await decide(token, 'RESCAN').expect(200);

    expect((await view(token).expect(200)).body.state).toBe('decided');
  });

  it('an expired link is 410 even when the rescan passed', async () => {
    const { id, token } = await sentCase();
    await decide(token, 'RESCAN').expect(200);
    await rescanWith(id, 1.202);
    await expire(id);

    const recorded = {
      message: 'This link has expired. Your answer was recorded: Rescan now.',
    };
    expect((await view(token).expect(410)).body).toEqual(recorded);
    expect((await decide(token, 'RESCAN').expect(410)).body).toEqual(recorded);
  });

  // The demo storyline end to end: the fcz-auto scenario is flagged and
  // auto-sent, the dentist asks for a rescan, the rescan passes, and the case
  // ends FirstFit Guaranteed (its Rx leaves nothing for a technician).
  it('the fcz-auto scenario ends ELIGIBLE after a passing rescan', async () => {
    // storylineRx is the engine's mock response for these notes.
    expect(SCENARIOS['fcz-auto'].rxNotes).toBe(STORYLINE_NOTES);
    // The form the engine test pins with these notes (test_rx_api.py,
    // test_extract_storyline_with_scenario_form_has_no_issues).
    expect(SCENARIOS['fcz-auto'].rxStructured).toEqual({
      fdi: 36,
      restoration_type: 'crown',
      material: null,
      shade: null,
    });
    const created = await http()
      .post('/intake/simulate')
      .send({ scenario: 'fcz-auto' })
      .expect(202);
    const first = await prisma.intakeSubmission.findUniqueOrThrow({
      where: { id: created.body.submissionId },
    });
    await prisma.intakeSubmission.update({
      where: { id: first.id },
      data: {
        rawPayload: {
          ...(first.rawPayload as Record<string, unknown>),
          meshPrefix: await uploadMeshes('first'),
        },
      },
    });
    await expect(app.get(IntakeWorker).handle(first.id)).resolves.toBe(
      'processed',
    );
    const { caseId } = await prisma.intakeSubmission.findUniqueOrThrow({
      where: { id: first.id },
    });
    const id = caseId!;
    const run1 = await prisma.qcRun.findFirstOrThrow({
      where: { caseId: id, attempt: 1 },
    });
    h.clearance.mockResolvedValue(clearanceResponse(0.6));
    h.rxExtract.mockResolvedValue(storylineRx());
    await h.qcWorker.handle(id, run1.id);
    await h.rxWorker.handle(id);
    expect((await load(id)).status).toBe(CaseStatus.QC_FLAGGED);
    await expect(router.route(id)).resolves.toBe('auto');
    await decide(await relink(id), 'RESCAN').expect(200);

    const rescan = await http()
      .post('/intake/simulate/rescan')
      .send({ caseId: id })
      .expect(202);
    await prisma.intakeSubmission.update({
      where: { id: rescan.body.submissionId },
      data: { rawPayload: { meshPrefix: await uploadMeshes() } },
    });
    await expect(
      app.get(IntakeWorker).handle(rescan.body.submissionId),
    ).resolves.toBe('processed');
    const run2 = await prisma.qcRun.findFirstOrThrow({
      where: { caseId: id, attempt: 2 },
    });
    h.clearance.mockResolvedValue(clearanceResponse(1.202));
    await expect(h.qcWorker.handle(id, run2.id)).resolves.toBe('recorded');

    const c = await load(id);
    expect(c.status).toBe(CaseStatus.QC_PASSED);
    expect(c.guaranteeStatus).toBe(GuaranteeStatus.ELIGIBLE);
    expect(verifyChain(c.events).valid).toBe(true);
  });

  /** A small mesh set under a unique test prefix. */
  async function uploadMeshes(tag = 'rescan'): Promise<string> {
    const prefix = `test-dentist/${randomUUID()}/`;
    for (const [name, body] of [
      ['prep.stl', `prep ${tag}`],
      ['opposing.stl', `opposing ${tag}`],
      ['case.json', JSON.stringify({ roi: ROI, toothFdi: 36 })],
    ]) {
      keys.push(prefix + name);
      await s3Client.send(
        new PutObjectCommand({
          Bucket: s3.bucket,
          Key: prefix + name,
          Body: body,
        }),
      );
    }
    return prefix;
  }
});
