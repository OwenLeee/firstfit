import { localDate } from '../src/dates.js';
import {
  CaseFileKind,
  CaseStatus,
  GuaranteeStatus,
} from '../src/generated/prisma/enums.js';
import { REFERENCE_IDS } from '../src/reference/reference-data.js';
import { LabApp, MESSAGE } from './lab-app.js';
import {
  clearanceResponse,
  noShadeRx,
  ROI,
  startedCase,
  storylineRx,
} from './rx-fixtures.js';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('Ship and log a remake (integration)', () => {
  const lab = new LabApp();

  beforeAll(() => lab.setup());
  afterAll(() => lab.teardown());
  beforeEach(() => lab.reset());
  afterEach(() => vi.restoreAllMocks());

  const ship = (id: string, shippedBy = 'Dana') =>
    lab.http().post(`/cases/${id}/ship`).send({ shippedBy });
  const logRemake = (id: string, body: Record<string, unknown> = {}) =>
    lab
      .http()
      .post(`/cases/${id}/remake`)
      .send({
        reason: 'TOO_THIN_OR_PERFORATED',
        note: 'Perforated at the cusp after adjustment.',
        loggedBy: 'J. Park',
        ...body,
      });
  const detail = async (id: string) =>
    (await lab.http().get(`/cases/${id}`).expect(200)).body;
  const kindOf = (e: { payload: unknown }) =>
    (e.payload as { kind?: unknown }).kind;

  /** Flagged at 0.60 mm, the dentist chose Proceed as is: READY_FOR_DESIGN, EXCLUDED. */
  async function proceededCase(): Promise<string> {
    const { id, token } = await lab.sentCase(0.6);
    await lab.decide(token, 'PROCEED').expect(200);
    return id;
  }

  /** Passed QC at 1.20 mm: QC_PASSED, ELIGIBLE. */
  async function passedCase(): Promise<string> {
    const { id, qcRunId } = await startedCase(lab.prisma, lab.h);
    lab.h.clearance.mockResolvedValue(clearanceResponse(1.2));
    lab.h.rxExtract.mockResolvedValue(storylineRx());
    await lab.h.qcWorker.handle(id, qcRunId);
    await lab.h.rxWorker.handle(id);
    const c = await lab.load(id);
    expect(c.status).toBe(CaseStatus.QC_PASSED);
    expect(c.guaranteeStatus).toBe(GuaranteeStatus.ELIGIBLE);
    return id;
  }

  /** A case moved to READY_FOR_DESIGN with no QC run and no decision. */
  async function noRecordCase(): Promise<string> {
    const t = lab.h.transitions;
    const c = await t.createCase({
      labId: REFERENCE_IDS.lab,
      doctorId: REFERENCE_IDS.doctorLee,
      rxStructured: {},
      rxNotes: '',
      scanSubmittedAt: new Date(),
      toothFdi: 36,
      roi: ROI,
      actor: 'tech',
    });
    await lab.prisma.caseFile.create({
      data: {
        caseId: c.id,
        kind: CaseFileKind.PREP_ARCH,
        storageKey: `cases/${c.id}/prep.stl`,
        sha256: '1'.repeat(64),
      },
    });
    for (const to of [
      CaseStatus.QC_RUNNING,
      CaseStatus.QC_PASSED,
      CaseStatus.READY_FOR_DESIGN,
    ]) {
      await t.transition(c.id, to, 'system', {});
    }
    return c.id;
  }

  /** Shipped after the dentist's own Proceed. */
  async function shippedExcluded(): Promise<string> {
    const id = await proceededCase();
    await ship(id).expect(200);
    return id;
  }

  it('ship moves READY_FOR_DESIGN to SHIPPED and records the guarantee status in the event', async () => {
    const id = await proceededCase();
    const before = await lab.load(id);

    const res = await ship(id).expect(200);

    const c = await lab.load(id);
    expect(c.status).toBe(CaseStatus.SHIPPED);
    expect(c.shippedAt?.toISOString()).toBe(res.body.shippedAt);
    expect(c.events).toHaveLength(before.events.length + 1);
    expect(c.events.at(-1)).toMatchObject({
      fromStatus: CaseStatus.READY_FOR_DESIGN,
      toStatus: CaseStatus.SHIPPED,
      actor: 'Dana',
      payload: {
        kind: 'shipped',
        shipped_by: 'Dana',
        guarantee_status: 'EXCLUDED',
      },
    });
    expect(await lab.logCheck(id)).toEqual({ valid: true, brokenAtSeq: null });
  });

  it('a passed case ships with guarantee status ELIGIBLE recorded in the event', async () => {
    const id = await passedCase();
    const before = await lab.load(id);

    await ship(id).expect(200);

    const c = await lab.load(id);
    const added = c.events.slice(before.events.length);
    expect(added).toHaveLength(2);
    const [released, shipped] = added as [
      (typeof added)[number],
      (typeof added)[number],
    ];
    expect(released).toMatchObject({
      fromStatus: CaseStatus.QC_PASSED,
      toStatus: CaseStatus.READY_FOR_DESIGN,
      payload: { kind: 'released_to_design', released_by: 'Dana' },
    });
    expect(shipped).toMatchObject({
      seq: released.seq + 1,
      prevHash: released.hash,
      fromStatus: CaseStatus.READY_FOR_DESIGN,
      toStatus: CaseStatus.SHIPPED,
      payload: { kind: 'shipped', guarantee_status: 'ELIGIBLE' },
    });
    expect(c.status).toBe(CaseStatus.SHIPPED);
    expect(await lab.logCheck(id)).toEqual({ valid: true, brokenAtSeq: null });
  });

  it('ship outside QC_PASSED and READY_FOR_DESIGN is 409', async () => {
    const { id } = await lab.sentCase();
    const before = await lab.load(id);

    const res = await ship(id).expect(409);

    expect(res.body).toMatchObject({ status: CaseStatus.AWAITING_DECISION });
    const after = await lab.load(id);
    expect(after.events).toHaveLength(before.events.length);
    expect(after.shippedAt).toBeNull();
  });

  it('ship needs a shippedBy', async () => {
    const id = await proceededCase();
    await ship(id, '  ').expect(400);
    await lab.http().post(`/cases/${id}/ship`).send({}).expect(400);
    expect((await lab.load(id)).status).toBe(CaseStatus.READY_FOR_DESIGN);
  });

  it('two ships at once record one', async () => {
    const id = await passedCase();
    const before = await lab.load(id);

    const results = await Promise.all([ship(id, 'Dana'), ship(id, 'J. Park')]);

    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    const lost = results.find((r) => r.status === 409)!;
    expect(lost.body).toMatchObject({ status: CaseStatus.SHIPPED });
    const c = await lab.load(id);
    expect(c.events).toHaveLength(before.events.length + 2);
    expect(c.events.filter((e) => kindOf(e) === 'shipped')).toHaveLength(1);
  });

  it('log remake on an excluded case suggests charge per policy at 50%', async () => {
    const id = await shippedExcluded();

    const res = await logRemake(id).expect(201);

    const c = await lab.load(id);
    expect(c.status).toBe(CaseStatus.REMAKE_REVIEW);
    const remake = await lab.prisma.remake.findUniqueOrThrow({
      where: { caseId: id },
    });
    expect(res.body).toEqual({ remakeId: remake.id });
    expect(remake).toMatchObject({
      reason: 'TOO_THIN_OR_PERFORATED',
      loggedBy: 'J. Park',
      suggestion: 'CHARGE_PER_POLICY',
      suggestedChargeRatePct: 50,
      shippedGuaranteeStatus: 'EXCLUDED',
      outcome: null,
    });
    expect(remake.suggestionBasis).toMatchObject({
      reasonGroup: 'clearance',
      shippedGuaranteeStatus: 'EXCLUDED',
      hasQcRecord: true,
      dentistChoice: 'PROCEED',
      decidedBy: 'DENTIST',
      minClearanceMm: 0.6,
      followUp: null,
    });
    expect(c.events.at(-1)).toMatchObject({
      fromStatus: CaseStatus.SHIPPED,
      toStatus: CaseStatus.REMAKE_REVIEW,
      actor: 'J. Park',
      payload: {
        kind: 'remake_logged',
        remake_id: remake.id,
        reason: 'TOO_THIN_OR_PERFORATED',
        reason_group: 'clearance',
        requested_on: localDate(new Date()),
        note: 'Perforated at the cusp after adjustment.',
        logged_by: 'J. Park',
        suggestion: 'CHARGE_PER_POLICY',
        suggested_charge_rate_pct: 50,
      },
    });
  });

  it('log remake on a case the lab proceeded after a call suggests technician judges', async () => {
    const { id, token } = await lab.sentCase(0.6);
    await lab.decide(token, 'CALL_ME').expect(200);
    const agreed = 'Dentist agreed on the phone to go ahead.';
    await lab
      .http()
      .post(`/cases/${id}/follow-up`)
      .send({ outcome: 'PROCEED', note: agreed, recordedBy: 'Sam' })
      .expect(200);
    await ship(id).expect(200);
    const followUpEvent = (await lab.load(id)).events.find(
      (e) => kindOf(e) === 'follow_up_resolved',
    )!;

    await logRemake(id).expect(201);

    const remake = await lab.prisma.remake.findUniqueOrThrow({
      where: { caseId: id },
    });
    const followUp = {
      recordedBy: 'Sam',
      recordedAt: followUpEvent.createdAt.toISOString(),
      note: agreed,
    };
    expect(remake.suggestion).toBe('TECHNICIAN_JUDGES');
    expect(remake.suggestedChargeRatePct).toBeNull();
    expect(remake.suggestionBasis).toMatchObject({
      reasonGroup: 'clearance',
      shippedGuaranteeStatus: 'EXCLUDED',
      dentistChoice: 'CALL_ME',
      followUp,
    });
    const view = (await detail(id)).remake;
    expect(view.evidence.followUp).toEqual(followUp);
    expect(view.suggestion.basis.followUp).toEqual(followUp);
  });

  it('log remake for shade is outside the guarantee', async () => {
    const id = await shippedExcluded();

    await logRemake(id, { reason: 'SHADE' }).expect(201);

    const remake = await lab.prisma.remake.findUniqueOrThrow({
      where: { caseId: id },
    });
    expect(remake.suggestion).toBe('OUTSIDE_GUARANTEE');
    expect(remake.suggestedChargeRatePct).toBeNull();
    expect(remake.suggestionBasis).toMatchObject({ reasonGroup: 'other' });
  });

  it('log remake with no QC record suggests technician judges', async () => {
    const id = await noRecordCase();
    await ship(id).expect(200);

    await logRemake(id).expect(201);

    const remake = await lab.prisma.remake.findUniqueOrThrow({
      where: { caseId: id },
    });
    expect(remake).toMatchObject({
      suggestion: 'TECHNICIAN_JUDGES',
      qcRunId: null,
      dentistDecisionId: null,
      shippedGuaranteeStatus: 'NOT_APPLICABLE',
    });
    expect(remake.suggestionBasis).toMatchObject({
      hasQcRecord: false,
      dentistChoice: null,
      minClearanceMm: null,
    });
    const view = (await detail(id)).remake;
    expect(view.evidence.qcRun).toBeNull();
    expect(view.evidence.findings).toEqual([]);
    expect(view.evidence.dentistDecision).toBeNull();
  });

  it('two logs at once record one remake', async () => {
    const id = await shippedExcluded();

    const results = await Promise.all([
      logRemake(id),
      logRemake(id, { reason: 'SHADE' }),
    ]);

    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      201, 409,
    ]);
    const lost = results.find((r) => r.status === 409)!;
    expect(lost.body).toMatchObject({ status: CaseStatus.REMAKE_REVIEW });
    expect(await lab.prisma.remake.count({ where: { caseId: id } })).toBe(1);
    const c = await lab.load(id);
    expect(c.events.filter((e) => kindOf(e) === 'remake_logged')).toHaveLength(
      1,
    );
  });

  it('requested date in the future is 400', async () => {
    const id = await shippedExcluded();
    const tomorrow = localDate(new Date(Date.now() + DAY_MS));

    await logRemake(id, { requestedOn: tomorrow }).expect(400);

    expect((await lab.load(id)).status).toBe(CaseStatus.SHIPPED);
    expect(await lab.prisma.remake.count()).toBe(0);
  });

  it('requested date before shipping is 400', async () => {
    const id = await shippedExcluded();
    const yesterday = localDate(new Date(Date.now() - DAY_MS));

    await logRemake(id, { requestedOn: yesterday }).expect(400);
    await logRemake(id, { requestedOn: '2026-02-30' }).expect(400);
    await logRemake(id, { requestedOn: '19-12-2026' }).expect(400);

    expect((await lab.load(id)).status).toBe(CaseStatus.SHIPPED);
    await logRemake(id, { requestedOn: localDate(new Date()) }).expect(201);
  });

  it('unknown reason is 400', async () => {
    const id = await shippedExcluded();

    await logRemake(id, { reason: 'WRONG_TOOTH' }).expect(400);
    await logRemake(id, { reason: undefined }).expect(400);

    expect(await lab.prisma.remake.count()).toBe(0);
  });

  it('blank loggedBy is 400', async () => {
    const id = await shippedExcluded();

    await logRemake(id, { loggedBy: ' ' }).expect(400);
    await logRemake(id, { loggedBy: 'x'.repeat(101) }).expect(400);
    await logRemake(id, { note: 'x'.repeat(501) }).expect(400);

    expect(await lab.prisma.remake.count()).toBe(0);
  });

  it('log remake outside SHIPPED is 409', async () => {
    const id = await proceededCase();

    const res = await logRemake(id).expect(409);

    expect(res.body).toMatchObject({ status: CaseStatus.READY_FOR_DESIGN });
    expect(await lab.prisma.remake.count()).toBe(0);
  });

  it('a remake logged on a case whose log was tampered with after shipping leaves it to the technician', async () => {
    const id = await shippedExcluded();
    const shipped = (await lab.load(id)).events.at(-1)!;
    expect(kindOf(shipped)).toBe('shipped');
    // Edited in place after the fact, to a guarantee the case never had:
    // the stored hash no longer matches.
    await lab.prisma.caseEvent.update({
      where: { id: shipped.id },
      data: {
        payload: {
          ...(shipped.payload as Record<string, unknown>),
          guarantee_status: 'ELIGIBLE',
        },
      },
    });

    await logRemake(id).expect(201);

    const body = await detail(id);
    expect(body.chain).toEqual({ valid: false, brokenAtSeq: shipped.seq });
    expect(body.remake.evidence.chain).toEqual(body.chain);
    expect(body.remake.suggestion).toMatchObject({
      kind: 'TECHNICIAN_JUDGES',
      chargeRatePct: null,
    });
    expect(body.remake.suggestion.basis.logBrokenAtSeq).toBe(
      body.chain.brokenAtSeq,
    );
  });

  it('a passed case shipped while its Rx was unsettled suggests technician judges', async () => {
    const { id, qcRunId } = await startedCase(lab.prisma, lab.h);
    lab.h.clearance.mockResolvedValue(clearanceResponse(1.2));
    lab.h.rxExtract.mockResolvedValue(noShadeRx());
    await lab.h.qcWorker.handle(id, qcRunId);
    await lab.h.rxWorker.handle(id);
    const passed = await lab.load(id);
    expect(passed.status).toBe(CaseStatus.QC_PASSED);
    expect(passed.guaranteeStatus).toBe(GuaranteeStatus.PENDING_RX);
    await ship(id).expect(200);
    expect((await lab.load(id)).events.at(-1)!.payload).toMatchObject({
      kind: 'shipped',
      guarantee_status: 'PENDING_RX',
    });

    await logRemake(id, { reason: 'HIGH_OCCLUSION' }).expect(201);

    const remake = await lab.prisma.remake.findUniqueOrThrow({
      where: { caseId: id },
    });
    expect(remake).toMatchObject({
      suggestion: 'TECHNICIAN_JUDGES',
      shippedGuaranteeStatus: 'PENDING_RX',
    });
    expect(remake.suggestionBasis).toMatchObject({
      reasonGroup: 'clearance',
      hasQcRecord: true,
      shippedGuaranteeStatus: 'PENDING_RX',
    });
    const view = (await detail(id)).remake;
    expect(view.evidence.shippedGuaranteeStatus).toBe('PENDING_RX');
    expect(view.evidence.chain).toEqual({ valid: true, brokenAtSeq: null });
  });

  it('detail shows the remake with evidence and a verified chain', async () => {
    const id = await shippedExcluded();
    await logRemake(id).expect(201);
    const c = await lab.load(id);
    const decision = c.decisions[0]!;
    const finding = await lab.prisma.qcFinding.findFirstOrThrow({
      where: { caseId: id },
    });

    const body = await detail(id);

    expect(body).toMatchObject({
      status: CaseStatus.REMAKE_REVIEW,
      doctorId: REFERENCE_IDS.doctorLee,
      shippedAt: c.shippedAt!.toISOString(),
      synthetic: false,
      chain: { valid: true, brokenAtSeq: null },
    });
    expect(body.remake).toMatchObject({
      reason: 'TOO_THIN_OR_PERFORATED',
      reasonLabel: 'Too thin or perforated after adjustment',
      reasonGroup: 'clearance',
      requestedOn: localDate(new Date()),
      note: 'Perforated at the cusp after adjustment.',
      loggedBy: 'J. Park',
      suggestion: {
        kind: 'CHARGE_PER_POLICY',
        chargeRatePct: 50,
        basis: { dentistChoice: 'PROCEED', minClearanceMm: 0.6 },
      },
      policyChargeRatePct: 50,
      decision: null,
      evidence: {
        qcRun: { attempt: 1, minClearanceMm: 0.6, thresholdMm: 1 },
        dentistDecision: {
          choice: 'PROCEED',
          decidedBy: 'DENTIST',
          decidedAt: decision.decidedAt!.toISOString(),
          sentAt: decision.sentAt!.toISOString(),
          subject: MESSAGE.subject,
          body: MESSAGE.body,
          hash: decision.hash,
        },
        followUp: null,
        shippedGuaranteeStatus: 'EXCLUDED',
        chain: { valid: true, brokenAtSeq: null },
      },
    });
    expect(body.remake.evidence.findings).toEqual([
      expect.objectContaining({ id: finding.id, type: 'CLEARANCE' }),
    ]);
    const labels = body.timeline.map((s: { label: string }) => s.label);
    expect(labels.slice(-2)).toEqual(['Shipped', 'Remake logged']);
  });

  it("after ship, log remake and each of them at once, the detail's log check is still valid", async () => {
    const id = await passedCase();
    await Promise.all([ship(id), ship(id)]);
    expect((await detail(id)).chain).toEqual({
      valid: true,
      brokenAtSeq: null,
    });
    await Promise.all([logRemake(id), logRemake(id)]);

    const body = await detail(id);

    expect(body.status).toBe(CaseStatus.REMAKE_REVIEW);
    expect(body.chain).toEqual({ valid: true, brokenAtSeq: null });
    expect(body.events.at(-1).toStatus).toBe(body.status);
    expect(await lab.logCheck(id)).toEqual({ valid: true, brokenAtSeq: null });
  });

  it('a logged remake is in the review view and its count', async () => {
    const id = await shippedExcluded();
    const before = (await lab.http().get('/cases?view=review').expect(200))
      .body;

    await logRemake(id).expect(201);

    const after = (await lab.http().get('/cases?view=review').expect(200)).body;
    expect(after.reviewTotal).toBe(before.reviewTotal + 1);
    expect(after.items.map((i: { id: string }) => i.id)).toContain(id);
    expect(after.items.find((i: { id: string }) => i.id === id)).toMatchObject({
      doctorId: REFERENCE_IDS.doctorLee,
      shippedAt: expect.any(String),
    });
  });
});
