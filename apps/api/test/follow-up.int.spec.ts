import {
  CaseStatus,
  DecisionStatus,
  GuaranteeStatus,
  QcFindingType,
} from '../src/generated/prisma/enums.js';
import { Sweeper } from '../src/qc/sweeper.js';
import { LabApp } from './lab-app.js';

describe('Follow-up outcome (integration)', () => {
  const lab = new LabApp();

  beforeAll(() => lab.setup());
  afterAll(() => lab.teardown());
  beforeEach(() => lab.reset());
  afterEach(() => vi.restoreAllMocks());

  const record = (id: string, body: Record<string, unknown>) =>
    lab.http().post(`/cases/${id}/follow-up`).send(body);
  const rescanBody = {
    outcome: 'RESCAN',
    note: 'Dentist will rescan on Thursday.',
    recordedBy: 'J. Park',
  };
  const proceedBody = {
    outcome: 'PROCEED',
    note: 'Agreed on the phone to go ahead with this scan.',
    recordedBy: 'J. Park',
  };

  /** A sent case the dentist answered with Call me. */
  async function calledCase(): Promise<string> {
    const { id, token } = await lab.sentCase();
    await lab.decide(token, 'CALL_ME').expect(200);
    expect((await lab.load(id)).status).toBe(CaseStatus.FOLLOW_UP);
    return id;
  }

  /** A sent case whose link ran out unanswered, moved by the sweep. */
  async function expiredCase(): Promise<string> {
    const { id } = await lab.sentCase();
    await lab.prisma.decision.updateMany({
      where: { caseId: id },
      data: { tokenExpiresAt: new Date(Date.now() - 1_000) },
    });
    await expect(
      lab.app.get(Sweeper).expireDecisions(new Date()),
    ).resolves.toBe(1);
    expect((await lab.load(id)).status).toBe(CaseStatus.FOLLOW_UP);
    return id;
  }

  const resolvedEvents = async (id: string) =>
    (await lab.load(id)).events.filter(
      (e) => (e.payload as { kind?: unknown }).kind === 'follow_up_resolved',
    );

  it('rescan after a call puts the case on hold and the portal can submit a rescan', async () => {
    const id = await calledCase();

    const res = await record(id, rescanBody).expect(200);

    expect(res.body).toEqual({ status: CaseStatus.ON_HOLD });
    const c = await lab.load(id);
    expect(c.status).toBe(CaseStatus.ON_HOLD);
    expect(c.guaranteeStatus).toBe(GuaranteeStatus.NOT_APPLICABLE);
    const event = c.events.at(-1)!;
    expect(event).toMatchObject({
      fromStatus: CaseStatus.FOLLOW_UP,
      toStatus: CaseStatus.ON_HOLD,
      actor: 'J. Park',
    });
    expect(event.payload).toEqual({
      kind: 'follow_up_resolved',
      outcome: 'RESCAN',
      note: rescanBody.note,
      recorded_by: 'J. Park',
      decision_id: c.decisions[0]!.id,
    });
    await lab
      .http()
      .post('/intake/simulate/rescan')
      .send({ caseId: id })
      .expect(202);
  });

  it('proceed after a call moves to READY_FOR_DESIGN and excludes the guarantee for the clearance finding', async () => {
    const id = await calledCase();

    const res = await record(id, proceedBody).expect(200);

    expect(res.body).toEqual({ status: CaseStatus.READY_FOR_DESIGN });
    const c = await lab.load(id);
    const finding = await lab.prisma.qcFinding.findFirstOrThrow({
      where: { caseId: id, type: QcFindingType.CLEARANCE },
    });
    expect(c.status).toBe(CaseStatus.READY_FOR_DESIGN);
    expect(c.guaranteeStatus).toBe(GuaranteeStatus.EXCLUDED);
    expect(c.guaranteeExcludedFindingId).toBe(finding.id);
    expect(c.events.at(-1)!.payload).toMatchObject({
      kind: 'follow_up_resolved',
      outcome: 'PROCEED',
    });
  });

  it('a case whose link ran out is closed the same way', async () => {
    const id = await expiredCase();

    await record(id, proceedBody).expect(200);

    const c = await lab.load(id);
    expect(c.status).toBe(CaseStatus.READY_FOR_DESIGN);
    expect(c.guaranteeStatus).toBe(GuaranteeStatus.EXCLUDED);
    expect(c.decisions[0]!.status).toBe(DecisionStatus.EXPIRED);
    expect(c.events.at(-1)!.payload).toMatchObject({
      kind: 'follow_up_resolved',
      decision_id: c.decisions[0]!.id,
    });
  });

  it('outside FOLLOW_UP is 409 with nothing recorded', async () => {
    const { id } = await lab.sentCase();
    const before = await lab.load(id);

    const res = await record(id, rescanBody).expect(409);

    expect(res.body).toMatchObject({ status: CaseStatus.AWAITING_DECISION });
    const after = await lab.load(id);
    expect(after.status).toBe(CaseStatus.AWAITING_DECISION);
    expect(after.events).toHaveLength(before.events.length);
  });

  it('a blank note, an unknown outcome and a blank recordedBy are 400', async () => {
    const id = await calledCase();
    const before = await lab.load(id);

    await record(id, { ...rescanBody, note: '   ' }).expect(400);
    await record(id, { ...rescanBody, note: undefined }).expect(400);
    await record(id, { ...rescanBody, note: 'x'.repeat(501) }).expect(400);
    await record(id, { ...rescanBody, outcome: 'CALL_ME' }).expect(400);
    await record(id, { ...rescanBody, recordedBy: ' ' }).expect(400);
    await record(id, { ...rescanBody, recordedBy: 'x'.repeat(101) }).expect(
      400,
    );
    await lab.http().post(`/cases/${id}/follow-up`).send().expect(400);

    const after = await lab.load(id);
    expect(after.status).toBe(CaseStatus.FOLLOW_UP);
    expect(after.events).toHaveLength(before.events.length);
  });

  it('two outcomes at once record one', async () => {
    const id = await calledCase();

    const results = await Promise.all([
      record(id, rescanBody),
      record(id, proceedBody),
    ]);

    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    const won = results.find((r) => r.status === 200)!;
    const lost = results.find((r) => r.status === 409)!;
    expect(lost.body).toMatchObject({ status: won.body.status });
    expect(await resolvedEvents(id)).toHaveLength(1);
    expect((await lab.load(id)).status).toBe(won.body.status);
  });

  it('the log check is valid after each outcome and the decision row is unchanged', async () => {
    for (const [make, body] of [
      [calledCase, rescanBody],
      [calledCase, proceedBody],
      [expiredCase, rescanBody],
      [expiredCase, proceedBody],
    ] as const) {
      const id = await make();
      const decisionBefore = (await lab.load(id)).decisions[0]!;

      await record(id, body).expect(200);

      expect(await lab.logCheck(id)).toEqual({
        valid: true,
        brokenAtSeq: null,
      });
      expect((await lab.load(id)).decisions[0]).toEqual(decisionBefore);
    }
  });

  it("a dentist's own Proceed still excludes the guarantee", async () => {
    const { id, token } = await lab.sentCase();

    await lab.decide(token, 'PROCEED').expect(200);

    const c = await lab.load(id);
    const finding = await lab.prisma.qcFinding.findFirstOrThrow({
      where: { caseId: id, type: QcFindingType.CLEARANCE },
    });
    expect(c.status).toBe(CaseStatus.READY_FOR_DESIGN);
    expect(c.guaranteeStatus).toBe(GuaranteeStatus.EXCLUDED);
    expect(c.guaranteeExcludedFindingId).toBe(finding.id);
    expect(c.decidedAt).not.toBeNull();
  });
});
