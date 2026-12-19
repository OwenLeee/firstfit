import { CaseStatus } from '../src/generated/prisma/enums.js';
import { LabApp } from './lab-app.js';

describe('Lab remake decision (integration)', () => {
  const lab = new LabApp();

  beforeAll(() => lab.setup());
  afterAll(() => lab.teardown());
  beforeEach(() => lab.reset());
  afterEach(() => vi.restoreAllMocks());

  const decide = (id: string, body: Record<string, unknown>) =>
    lab
      .http()
      .post(`/cases/${id}/remake/decision`)
      .send({ decidedBy: 'M. Ortiz', ...body });
  const decidedEvents = async (id: string) =>
    (await lab.load(id)).events.filter(
      (e) => (e.payload as { kind?: unknown }).kind === 'remake_decided',
    );

  /** Flagged at 0.60 mm, the dentist proceeded, shipped. */
  async function shippedCase(): Promise<string> {
    const { id, token } = await lab.sentCase(0.6);
    await lab.decide(token, 'PROCEED').expect(200);
    await lab
      .http()
      .post(`/cases/${id}/ship`)
      .send({ shippedBy: 'Dana' })
      .expect(200);
    return id;
  }

  /** A remake logged on a shipped case; `reason` picks the suggestion. */
  async function remakeCase(reason = 'TOO_THIN_OR_PERFORATED') {
    const id = await shippedCase();
    await lab
      .http()
      .post(`/cases/${id}/remake`)
      .send({ reason, loggedBy: 'J. Park' })
      .expect(201);
    return id;
  }

  /** Nothing recorded: the case waits in REMAKE_REVIEW, the remake undecided. */
  async function expectUndecided(id: string) {
    const c = await lab.load(id);
    expect(c.status).toBe(CaseStatus.REMAKE_REVIEW);
    const remake = await lab.prisma.remake.findUniqueOrThrow({
      where: { caseId: id },
    });
    expect(remake.outcome).toBeNull();
    expect(await decidedEvents(id)).toHaveLength(0);
  }

  it('goodwill against a charge suggestion needs a note', async () => {
    const id = await remakeCase();

    const refused = await decide(id, { outcome: 'WAIVED_GOODWILL' }).expect(
      400,
    );
    expect(refused.body.message).toBe(
      'A note is required when the decision differs from the suggestion',
    );
    await decide(id, { outcome: 'WAIVED_GOODWILL', note: '   ' }).expect(400);
    await expectUndecided(id);

    const res = await decide(id, {
      outcome: 'WAIVED_GOODWILL',
      note: 'Long-standing client; first remake this year.',
    }).expect(200);

    expect(res.body.decision).toMatchObject({
      outcome: 'WAIVED_GOODWILL',
      chargeRatePct: null,
      override: true,
      note: 'Long-standing client; first remake this year.',
      decidedBy: 'M. Ortiz',
    });
    const c = await lab.load(id);
    expect(c.status).toBe(CaseStatus.REMAKE_IN_PROGRESS);
    const remake = await lab.prisma.remake.findUniqueOrThrow({
      where: { caseId: id },
    });
    expect(c.events.at(-1)).toMatchObject({
      fromStatus: CaseStatus.REMAKE_REVIEW,
      toStatus: CaseStatus.REMAKE_IN_PROGRESS,
      actor: 'M. Ortiz',
      payload: {
        kind: 'remake_decided',
        remake_id: remake.id,
        outcome: 'WAIVED_GOODWILL',
        charge_rate_pct: null,
        suggestion: 'CHARGE_PER_POLICY',
        suggested_charge_rate_pct: 50,
        override: true,
        note: 'Long-standing client; first remake this year.',
        decided_by: 'M. Ortiz',
      },
    });
    expect(remake).toMatchObject({
      outcome: 'WAIVED_GOODWILL',
      override: true,
      decidedBy: 'M. Ortiz',
    });
    expect(remake.decidedAt).not.toBeNull();
    expect(await lab.logCheck(id)).toEqual({ valid: true, brokenAtSeq: null });
    expect(res.body.evidence.chain).toEqual({ valid: true, brokenAtSeq: null });
  });

  it('charged per policy at the policy rate needs no note', async () => {
    const id = await remakeCase();

    const res = await decide(id, {
      outcome: 'CHARGED_PER_POLICY',
      chargeRatePct: 50,
    }).expect(200);

    expect(res.body.decision).toMatchObject({
      outcome: 'CHARGED_PER_POLICY',
      chargeRatePct: 50,
      override: false,
      note: null,
    });
    const remake = await lab.prisma.remake.findUniqueOrThrow({
      where: { caseId: id },
    });
    expect(remake).toMatchObject({ chargeRatePct: 50, override: false });
    expect((await decidedEvents(id))[0]!.payload).toMatchObject({
      override: false,
      charge_rate_pct: 50,
    });
  });

  it('charged per policy at 40 is an override', async () => {
    const id = await remakeCase();

    await decide(id, {
      outcome: 'CHARGED_PER_POLICY',
      chargeRatePct: 40,
    }).expect(400);
    await expectUndecided(id);

    const res = await decide(id, {
      outcome: 'CHARGED_PER_POLICY',
      chargeRatePct: 40,
      note: 'Agreed a lower rate with the practice.',
    }).expect(200);
    expect(res.body.decision).toMatchObject({
      chargeRatePct: 40,
      override: true,
    });
  });

  it('charge rate 0, 101, 49.5 and "50%" are 400', async () => {
    const id = await remakeCase();

    for (const chargeRatePct of [0, 101, 49.5, '50%', null, undefined]) {
      await decide(id, {
        outcome: 'CHARGED_PER_POLICY',
        chargeRatePct,
        note: 'x',
      }).expect(400);
    }
    await expectUndecided(id);
  });

  it('charge rate with a covered outcome is 400', async () => {
    const id = await remakeCase();

    await decide(id, {
      outcome: 'COVERED_BY_GUARANTEE',
      chargeRatePct: 50,
      note: 'x',
    }).expect(400);
    await decide(id, { outcome: 'NO_CHARGE', note: 'x' }).expect(400);
    await decide(id, { outcome: 'NORMAL_REMAKE', decidedBy: ' ' }).expect(400);
    await decide(id, {
      outcome: 'NORMAL_REMAKE',
      note: 'x'.repeat(501),
    }).expect(400);
    await expectUndecided(id);
  });

  it('technician judges needs a note for any outcome', async () => {
    const id = await remakeCase('FRACTURE');
    const remake = await lab.prisma.remake.findUniqueOrThrow({
      where: { caseId: id },
    });
    expect(remake.suggestion).toBe('TECHNICIAN_JUDGES');

    for (const body of [
      { outcome: 'COVERED_BY_GUARANTEE' },
      { outcome: 'CHARGED_PER_POLICY', chargeRatePct: 50 },
      { outcome: 'WAIVED_GOODWILL' },
      { outcome: 'NORMAL_REMAKE' },
    ]) {
      await decide(id, body).expect(400);
    }
    await expectUndecided(id);

    const res = await decide(id, {
      outcome: 'COVERED_BY_GUARANTEE',
      note: 'Fracture at the thin cusp the scan flagged.',
    }).expect(200);
    expect(res.body.decision).toMatchObject({ override: false });
  });

  it('two decisions at once record one', async () => {
    const id = await remakeCase();

    const results = await Promise.all([
      decide(id, { outcome: 'CHARGED_PER_POLICY', chargeRatePct: 50 }),
      decide(id, { outcome: 'WAIVED_GOODWILL', note: 'Goodwill.' }),
    ]);

    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    const won = results.find((r) => r.status === 200)!;
    const lost = results.find((r) => r.status === 409)!;
    expect(lost.body.decision).toEqual(won.body.decision);
    expect(lost.body.id).toBe(won.body.id);
    expect(await decidedEvents(id)).toHaveLength(1);
    expect(await lab.logCheck(id)).toEqual({ valid: true, brokenAtSeq: null });
    // A later decision on the decided remake is 409 too.
    const again = await decide(id, { outcome: 'NORMAL_REMAKE', note: 'x' });
    expect(again.status).toBe(409);
    expect(again.body.decision).toEqual(won.body.decision);
  });

  it('decision before a remake is logged is 409', async () => {
    const id = await shippedCase();
    const before = await lab.load(id);

    const res = await decide(id, {
      outcome: 'CHARGED_PER_POLICY',
      chargeRatePct: 50,
    }).expect(409);

    expect(res.body).toMatchObject({ status: CaseStatus.SHIPPED });
    const after = await lab.load(id);
    expect(after.status).toBe(CaseStatus.SHIPPED);
    expect(after.events).toHaveLength(before.events.length);
  });

  it('the decision shows on the case detail and in its timeline', async () => {
    const id = await remakeCase();
    await decide(id, {
      outcome: 'CHARGED_PER_POLICY',
      chargeRatePct: 50,
    }).expect(200);

    const body = (await lab.http().get(`/cases/${id}`).expect(200)).body;

    expect(body.status).toBe(CaseStatus.REMAKE_IN_PROGRESS);
    expect(body.chain).toEqual({ valid: true, brokenAtSeq: null });
    expect(body.remake.decision).toMatchObject({
      outcome: 'CHARGED_PER_POLICY',
      chargeRatePct: 50,
      override: false,
    });
    const labels = body.timeline.map((s: { label: string }) => s.label);
    expect(labels.slice(-3)).toEqual([
      'Shipped',
      'Remake logged',
      'Remake decided',
    ]);
  });
});
