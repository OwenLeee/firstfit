import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { CasesService } from '../cases/cases.service.js';
import { GuaranteeStatus, QcFindingType } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { REASON_GROUP } from '../remakes/remake-rules.js';
import { DOCTOR_METRICS } from './doctor-metrics.config.js';
import type {
  DoctorDetailDto,
  DoctorPeriod,
  DoctorRowDto,
  GuaranteeCostEstimateDto,
  NextStepDto,
  PreventedEstimateDto,
} from './dto.js';
import {
  type CaseFacts,
  computeDoctorMetrics,
  type GuaranteeCostEstimate,
  type LabRates,
  labRates,
  type NextStep,
  type PreventedEstimate,
} from './metrics.js';

const DAY_MS = 86_400_000;
/** Name order, the same whatever the database collation. */
const byName = new Intl.Collator('en', { sensitivity: 'base' });

/** The surname: the last word of a display name ("Dr. G. O'Brien" -> "O'Brien"). */
export function surname(displayName: string): string {
  const words = displayName.trim().split(/\s+/);
  return words[words.length - 1] ?? '';
}

/** Surname order, then the whole name, then nothing else: never a rate. */
export function bySurname(a: string, b: string): number {
  return byName.compare(surname(a), surname(b)) || byName.compare(a, b);
}
const RECENT_CASES = 10;

/** What `facts` reads per case. */
const FACT_SELECT = {
  doctorId: true,
  scanSubmittedAt: true,
  synthetic: true,
  material: true,
  guaranteeStatus: true,
  shippedAt: true,
  qcRuns: {
    orderBy: { attempt: 'asc' },
    select: {
      attempt: true,
      clearanceDoneAt: true,
      findings: { select: { type: true } },
    },
  },
  decisions: {
    where: { sentAt: { not: null } },
    orderBy: { sentAt: 'desc' },
    take: 1,
    select: { sentAt: true, decidedAt: true },
  },
  remake: { select: { reason: true, outcome: true, decidedAt: true } },
} as const;

/** The start of a period: `defaultPeriodDays` before `now`, or null for all of it. */
export function periodSince(period: DoctorPeriod, now: Date): Date | null {
  return period === 'all'
    ? null
    : new Date(now.getTime() - DOCTOR_METRICS.defaultPeriodDays * DAY_MS);
}

const usd = (v: number) => Math.round(v * 100) / 100;
const pct = (v: number) => `${Math.round(v * 100)}%`;

/**
 * The rate as shown: the lab's exact fraction with a rounded gloss
 * ("10 ÷ 143 (≈ 7.0%)"), so the inputs on screen multiply to the figure on
 * screen; the assumed rate is exact as a percent ("7%").
 */
function rateValue(p: PreventedEstimate): string {
  if (p.rateSource.kind === 'assumed') return pct(p.rate);
  const { remade, proceeded } = p.rateSource;
  return `${remade} ÷ ${proceeded} (≈ ${((remade / proceeded) * 100).toFixed(1)}%)`;
}
const dollars = (v: number) => `$${v}`;

/** The prevented-remakes figure with its formula and inputs spelled out. */
export function preventedDto(p: PreventedEstimate): PreventedEstimateDto {
  const rateSource =
    p.rateSource.kind === 'lab'
      ? {
          kind: 'lab' as const,
          remade: p.rateSource.remade,
          proceeded: p.rateSource.proceeded,
        }
      : { kind: 'assumed' as const, remade: null, proceeded: null };
  return {
    label: 'Estimate',
    usd: usd(p.usd),
    formula:
      'rescans of clearance-flagged cases × remake rate after Proceed as is × average remake cost',
    inputs: [
      {
        name: 'Rescans of clearance-flagged cases',
        value: String(p.rescans),
        source: `${p.rescans} flagged ${p.rescans === 1 ? 'case' : 'cases'} rescanned and not then sent on as is (this dentist's cases scanned in the period)`,
      },
      {
        name: 'Remake rate after Proceed as is',
        value: rateValue(p),
        source:
          p.rateSource.kind === 'lab'
            ? `${p.rateSource.remade} of ${p.rateSource.proceeded} proceeded-after-flag cases were remade (lab history, synthetic)`
            : 'assumed',
      },
      {
        name: 'Average remake cost',
        value: dollars(p.costUsd),
        source: 'assumed',
      },
    ],
    rescans: p.rescans,
    rate: p.rate,
    rateSource,
    costUsd: p.costUsd,
  };
}

/** The guarantee-cost figure with its formula, inputs and what it leaves out. */
export function guaranteeCostDto(
  g: GuaranteeCostEstimate,
): GuaranteeCostEstimateDto {
  return {
    label: 'Estimate',
    usd: usd(g.usd),
    formula:
      '(remakes covered by the guarantee + remakes waived as goodwill) × average remake cost',
    inputs: [
      {
        name: 'Remakes covered by the guarantee',
        value: String(g.covered),
        source:
          "Lab decisions on remakes of this dentist's cases scanned in the period",
      },
      {
        name: 'Remakes waived as goodwill',
        value: String(g.goodwill),
        source:
          "Lab decisions on remakes of this dentist's cases scanned in the period",
      },
      {
        name: 'Average remake cost',
        value: dollars(g.costUsd),
        source: 'assumed',
      },
    ],
    covered: g.covered,
    goodwill: g.goodwill,
    costUsd: g.costUsd,
    included: [
      'Remakes covered by the guarantee',
      'Remakes waived as goodwill',
    ],
    excluded: [
      'The share the lab absorbs on a Charged per policy remake (normal remake policy)',
      'Normal remakes outside the guarantee',
      'Remakes logged but not yet decided',
    ],
  };
}

export function nextStepDto(s: NextStep): NextStepDto {
  switch (s.kind) {
    case 'prep_reference':
      return { kind: s.kind, title: s.title, url: s.url, reason: null };
    case 'callback_window':
      return { kind: s.kind, title: null, url: null, reason: null };
    case 'none':
      return { kind: s.kind, title: null, url: null, reason: s.reason };
  }
}

/** Per-dentist figures, computed on request from the case rows. */
@Injectable()
export class DoctorsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CasesService) private readonly cases: CasesService,
  ) {}

  /**
   * Every matching case as `CaseFacts`, by dentist, in one query. A case
   * with no completed first run has `firstRunFlagged: null`.
   */
  async facts(where: {
    labId?: string;
    doctorId?: string;
    since: Date | null;
  }): Promise<Map<string, CaseFacts[]>> {
    const rows = await this.prisma.case.findMany({
      where: {
        ...(where.labId !== undefined && { labId: where.labId }),
        ...(where.doctorId !== undefined && { doctorId: where.doctorId }),
        ...(where.since !== null && {
          scanSubmittedAt: { gte: where.since },
        }),
      },
      select: FACT_SELECT,
    });
    const byDoctor = new Map<string, CaseFacts[]>();
    for (const c of rows) {
      const first = c.qcRuns.find((r) => r.attempt === 1);
      const completed = first?.clearanceDoneAt != null;
      const types = completed
        ? [...new Set(first.findings.map((f) => f.type))]
        : [];
      const clearanceFlagged = types.includes(QcFindingType.CLEARANCE);
      const decision = c.decisions[0];
      const answered =
        decision?.sentAt != null && decision.decidedAt != null
          ? (decision.decidedAt.getTime() - decision.sentAt.getTime()) / 60_000
          : null;
      const f: CaseFacts = {
        scanSubmittedAt: c.scanSubmittedAt,
        synthetic: c.synthetic,
        material: c.material,
        firstRunFlagged: completed ? types.length > 0 : null,
        firstRunFindingTypes: types,
        rescanned: clearanceFlagged && c.qcRuns.some((r) => r.attempt >= 2),
        proceededAfterFlag:
          clearanceFlagged && c.guaranteeStatus === GuaranteeStatus.EXCLUDED,
        responseMinutes: answered,
        shipped: c.shippedAt !== null,
        remake: c.remake
          ? {
              group: REASON_GROUP[c.remake.reason],
              outcome: c.remake.outcome,
              decided: c.remake.decidedAt !== null,
            }
          : null,
      };
      const list = byDoctor.get(c.doctorId);
      if (list) list.push(f);
      else byDoctor.set(c.doctorId, [f]);
    }
    return byDoctor;
  }

  /** Every dentist in surname order, with the period's case count and first-time pass. Never ordered by a rate. */
  async list(period: DoctorPeriod, now: Date): Promise<DoctorRowDto[]> {
    const since = periodSince(period, now);
    const doctors = (
      await this.prisma.doctor.findMany({
        orderBy: { id: 'asc' },
        select: { id: true, displayName: true, labId: true },
      })
    ).sort((a, b) => bySurname(a.displayName, b.displayName));
    const facts = await this.facts({ since });
    // Each lab's rates, once: every dentist's rates shrink toward them.
    const labCases = new Map<string, CaseFacts[]>();
    for (const d of doctors) {
      const own = facts.get(d.id);
      if (!own) continue;
      const lab = labCases.get(d.labId);
      if (lab) lab.push(...own);
      else labCases.set(d.labId, [...own]);
    }
    const rates = new Map<string, LabRates>();
    const ratesOf = (labId: string) => {
      let r = rates.get(labId);
      if (!r) {
        r = labRates(labCases.get(labId) ?? []);
        rates.set(labId, r);
      }
      return r;
    };
    return doctors.map((d) => {
      const m = computeDoctorMetrics({
        doctor: facts.get(d.id) ?? [],
        lab: ratesOf(d.labId),
        // The list shows no estimates, so the all-time history is not read.
        labAllTime: [],
      });
      return {
        id: d.id,
        displayName: d.displayName,
        cases: m.cases,
        tooFew: m.tooFew,
        firstTimePass: m.firstTimePass,
        openRemakes: m.openRemakes,
      };
    });
  }

  /** One dentist's figures for the period, their estimates and newest cases. */
  async detail(
    id: string,
    period: DoctorPeriod,
    now: Date,
  ): Promise<DoctorDetailDto> {
    const doctor = await this.prisma.doctor.findUnique({
      where: { id },
      select: { id: true, displayName: true, labId: true },
    });
    if (!doctor) throw new NotFoundException(`Dentist ${id} not found`);
    const since = periodSince(period, now);
    const labPeriod = await this.facts({ labId: doctor.labId, since });
    const labAll =
      since === null
        ? labPeriod
        : await this.facts({ labId: doctor.labId, since: null });
    const flat = (m: Map<string, CaseFacts[]>) => [...m.values()].flat();
    const lab = labRates(flat(labPeriod));
    const m = computeDoctorMetrics({
      doctor: labPeriod.get(id) ?? [],
      lab,
      labAllTime: flat(labAll),
    });
    const recentCases = await this.cases.summaries({
      where: {
        doctorId: id,
        ...(since !== null && { scanSubmittedAt: { gte: since } }),
      },
      orderBy: [{ scanSubmittedAt: 'desc' }, { id: 'desc' }],
      take: RECENT_CASES,
    });
    return {
      id: doctor.id,
      displayName: doctor.displayName,
      period,
      minCases: DOCTOR_METRICS.minCases,
      labRates: {
        firstTimePass: lab.firstTimePass,
        clearanceFlag: lab.clearanceFlag,
      },
      cases: m.cases,
      liveCases: m.liveCases,
      tooFew: m.tooFew,
      firstTimePass: m.firstTimePass,
      clearanceFlag: m.clearanceFlag,
      flagMix: m.flagMix,
      responseMedianMin: m.responseMedianMin,
      responses: m.responses,
      rescan: m.rescan,
      remake: m.remake,
      openRemakes: m.openRemakes,
      prevented: preventedDto(m.prevented),
      guaranteeCost: guaranteeCostDto(m.guaranteeCost),
      nextStep: nextStepDto(m.nextStep),
      recentCases,
    };
  }
}
