import { randomUUID } from 'node:crypto';
import { DOCTOR_METRICS } from '../src/doctors/doctor-metrics.config.js';
import { DoctorsService, surname } from '../src/doctors/doctors.service.js';
import type { DoctorDetailDto, DoctorRowDto } from '../src/doctors/dto.js';
import { CaseStatus } from '../src/generated/prisma/enums.js';
import { HISTORY_DOCTORS } from '../src/history/doctors.js';
import { generateHistory } from '../src/history/generate-history.js';
import { writeHistory } from '../src/history/write-history.js';
import { REFERENCE_IDS } from '../src/reference/reference-data.js';
import { LabApp } from './lab-app.js';

/** Writing 2,000 cases takes seconds; Vitest's 5 s default is too short. */
const WRITE_TIMEOUT = 60_000;

/**
 * The history is anchored at this file's own clock, not a fixed date: it
 * ends 25 days before its anchor, so a fixed anchor would empty the 90-day
 * window as the calendar moves on. Service calls pass this `now`; HTTP calls
 * use the server's clock, a few seconds later.
 */
const now = new Date();

const idOf = (name: string) => {
  const d = HISTORY_DOCTORS.find((x) => x.displayName === name);
  if (!d) throw new Error(`no history dentist named ${name}`);
  return d.id;
};
const LEE = REFERENCE_IDS.doctorLee;
const HADDAD = idOf('Dr. P. Haddad');
const MOREAU = idOf('Dr. J. Moreau');

describe('Dentists (integration)', () => {
  const lab = new LabApp();
  let doctors: DoctorsService;

  beforeAll(async () => {
    await lab.setup();
    await lab.reset();
    await writeHistory(
      lab.prisma,
      generateHistory({ anchor: now, labId: REFERENCE_IDS.lab }),
    );
    doctors = lab.app.get(DoctorsService);
  }, WRITE_TIMEOUT);
  // Leaves no history dentists behind for the next spec file.
  afterAll(async () => {
    await lab.reset();
    await lab.teardown();
  });

  it('list has 30 dentists in surname order', async () => {
    const res = await lab.http().get('/doctors').expect(200);
    const rows = res.body as DoctorRowDto[];
    expect(rows).toHaveLength(30);
    const surnames = rows.map((r) => surname(r.displayName));
    const collator = new Intl.Collator('en', { sensitivity: 'base' });
    expect(surnames).toEqual([...surnames].sort(collator.compare));
    // "Dr. A. Brennan" files under B, "Dr. A. Lee" under L.
    expect(surnames.slice(0, 3)).toEqual(['Alvarez', 'Andersen', 'Brennan']);
    const haddad = rows.find((r) => r.id === HADDAD)!;
    // 12 cases in all, fewer of them in the last 90 days.
    expect(haddad.tooFew).toBe(true);
    expect(haddad.cases).toBeLessThanOrEqual(12);
    expect(haddad.firstTimePass.adjusted).toBeNull();
  });

  it('the list takes no sort parameter: surname order whatever is asked', async () => {
    const plain = await lab.http().get('/doctors').expect(200);
    const asked = await lab
      .http()
      .get('/doctors?sort=firstTimePass&order=desc')
      .expect(200);
    expect(asked.body).toEqual(plain.body);
  });

  it('Lee over 90 days has at least 25 cases and the prep reference step', async () => {
    const d = await doctors.detail(LEE, '90d', now);
    expect(d.cases).toBeGreaterThanOrEqual(25);
    expect(d.tooFew).toBe(false);
    expect(d.clearanceFlag.adjusted).not.toBeNull();
    expect(d.labRates.clearanceFlag).not.toBeNull();
    expect(d.clearanceFlag.adjusted!).toBeGreaterThanOrEqual(
      DOCTOR_METRICS.flagRateRatioForReference * d.labRates.clearanceFlag!,
    );
    expect(d.nextStep).toEqual({
      kind: 'prep_reference',
      title: DOCTOR_METRICS.prepReference.title,
      url: DOCTOR_METRICS.prepReference.url,
      reason: null,
    });
    // Only generated history so far: no live case.
    expect(d.liveCases).toBe(0);
    expect(d.recentCases.length).toBe(10);
    expect(d.recentCases.every((c) => c.doctorId === LEE)).toBe(true);
  });

  it('Moreau over 90 days gets the callback-window step', async () => {
    const d = await doctors.detail(MOREAU, '90d', now);
    expect(d.tooFew).toBe(false);
    expect(d.responses).toBeGreaterThanOrEqual(
      DOCTOR_METRICS.minResponsesForCallback,
    );
    expect(d.responseMedianMin!).toBeGreaterThan(
      DOCTOR_METRICS.slowResponseMinutes,
    );
    expect(d.nextStep.kind).toBe('callback_window');
  });

  it('Haddad is too few with counts only', async () => {
    const res = await lab.http().get(`/doctors/${HADDAD}`).expect(200);
    const d = res.body as DoctorDetailDto;
    expect(d.tooFew).toBe(true);
    expect(d.cases).toBeLessThan(DOCTOR_METRICS.minCases);
    expect(d.minCases).toBe(20);
    for (const r of [
      d.firstTimePass,
      d.clearanceFlag,
      d.rescan,
      d.remake.clearance,
      d.remake.other,
    ]) {
      expect(r.adjusted).toBeNull();
    }
    expect(d.nextStep).toEqual({
      kind: 'none',
      title: null,
      url: null,
      reason: 'too_few',
    });
    const all = await doctors.detail(HADDAD, 'all', now);
    expect(all.cases).toBe(12);
    expect(all.tooFew).toBe(true);
  });

  it('prevented estimate names its source as k of n proceeded cases', async () => {
    const d = await doctors.detail(LEE, '90d', now);
    const p = d.prevented;
    expect(p.label).toBe('Estimate');
    expect(p.rateSource.kind).toBe('lab');
    const { remade, proceeded } = p.rateSource;
    expect(proceeded!).toBeGreaterThanOrEqual(
      DOCTOR_METRICS.minProceededForRate,
    );
    expect(p.rate).toBeCloseTo(remade! / proceeded!, 10);
    expect(p.formula).toBe(
      'rescans of clearance-flagged cases × remake rate after Proceed as is × average remake cost',
    );
    // Only rescans not then sent on as is count toward the estimate.
    expect(p.rescans).toBeLessThanOrEqual(d.rescan.k);
    expect(p.inputs[0].source).toMatch(
      /^\d+ flagged cases? rescanned and not then sent on as is/,
    );
    const rateInput = p.inputs.find(
      (i) => i.name === 'Remake rate after Proceed as is',
    )!;
    expect(rateInput.source).toBe(
      `${remade} of ${proceeded} proceeded-after-flag cases were remade (lab history, synthetic)`,
    );
    expect(rateInput.value).toBe(
      `${remade} ÷ ${proceeded} (≈ ${((remade! / proceeded!) * 100).toFixed(1)}%)`,
    );
    // The inputs on screen multiply to the figure on screen, to the cent.
    expect(
      Math.round(((p.rescans * remade!) / proceeded!) * 70 * 100) / 100,
    ).toBe(p.usd);
    expect(p.usd).toBeCloseTo(
      (p.rescans * remade! * DOCTOR_METRICS.averageRemakeCostUsd) / proceeded!,
      2,
    );
  });

  it("guarantee cost lists what is and isn't included", async () => {
    const d = await doctors.detail(LEE, 'all', now);
    const g = d.guaranteeCost;
    expect(g.label).toBe('Estimate');
    expect(g.usd).toBe((g.covered + g.goodwill) * 70);
    expect(g.included).toEqual([
      'Remakes covered by the guarantee',
      'Remakes waived as goodwill',
    ]);
    expect(g.excluded).toContain(
      'The share the lab absorbs on a Charged per policy remake (normal remake policy)',
    );
    expect(g.inputs.map((i) => i.name)).toEqual([
      'Remakes covered by the guarantee',
      'Remakes waived as goodwill',
      'Average remake cost',
    ]);
  });

  it('period all counts more cases than 90d for Lee', async () => {
    const recent = await doctors.detail(LEE, '90d', now);
    const all = await doctors.detail(LEE, 'all', now);
    expect(all.cases).toBeGreaterThan(recent.cases);
    expect(all.period).toBe('all');
  });

  it('rates are never NaN or Infinity in any dentist row', async () => {
    const rows = (await doctors.list('90d', now)).concat(
      await doctors.list('all', now),
    );
    for (const r of rows) {
      for (const v of [r.firstTimePass.raw, r.firstTimePass.adjusted]) {
        expect(v === null || Number.isFinite(v)).toBe(true);
      }
    }
  });

  it('unknown dentist is 404', async () => {
    await lab.http().get(`/doctors/${randomUUID()}`).expect(404);
  });

  it('period 30d is 400', async () => {
    await lab.http().get('/doctors?period=30d').expect(400);
    await lab.http().get(`/doctors/${LEE}?period=30d`).expect(400);
  });

  // The tests that write run last.
  it("recording a goodwill decision on Lee's remake raises Lee's guarantee cost by 70", async () => {
    const before = await doctors.detail(LEE, 'all', now);
    const shipped = await lab.prisma.case.findFirstOrThrow({
      where: { doctorId: LEE, status: CaseStatus.SHIPPED, remake: null },
      orderBy: [{ shippedAt: 'desc' }, { id: 'asc' }],
    });
    await lab
      .http()
      .post(`/cases/${shipped.id}/remake`)
      .send({ reason: 'TOO_THIN_OR_PERFORATED', loggedBy: 'J. Park' })
      .expect(201);
    const open = await doctors.detail(LEE, 'all', now);
    expect(open.openRemakes).toBe(before.openRemakes + 1);
    await lab
      .http()
      .post(`/cases/${shipped.id}/remake/decision`)
      .send({
        outcome: 'WAIVED_GOODWILL',
        note: 'Goodwill for a long-standing practice.',
        decidedBy: 'M. Ortiz',
      })
      .expect(200);
    const after = await doctors.detail(LEE, 'all', now);
    expect(after.guaranteeCost.goodwill).toBe(
      before.guaranteeCost.goodwill + 1,
    );
    expect(after.guaranteeCost.usd).toBe(before.guaranteeCost.usd + 70);
    expect(after.openRemakes).toBe(before.openRemakes);
  });

  it('a case sent in live counts as live beside the generated history', async () => {
    const before = await doctors.detail(LEE, '90d', new Date());
    await lab.sentCase(0.6);
    const after = await doctors.detail(LEE, '90d', new Date());
    expect(after.cases).toBe(before.cases + 1);
    expect(after.liveCases).toBe(before.liveCases + 1);
  });
});
