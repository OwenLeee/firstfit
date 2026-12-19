import type { CaseSummary, DoctorDetail, DoctorRow } from '../api'

export const LEE_ID = '00000000-0000-4000-8000-00000000d001'

const rate = (k: number, n: number, adjusted: number | null = null) => ({
  k,
  n,
  raw: n === 0 ? null : k / n,
  adjusted,
})

export const rows: DoctorRow[] = [
  {
    id: LEE_ID,
    displayName: 'Dr. A. Lee',
    cases: 41,
    tooFew: false,
    firstTimePass: rate(25, 41, 0.66),
    openRemakes: 1,
  },
  {
    id: '00000000-0000-4000-8000-00000000d003',
    displayName: 'Dr. P. Haddad',
    cases: 12,
    tooFew: true,
    firstTimePass: rate(10, 12),
    openRemakes: 0,
  },
  {
    id: '00000000-0000-4000-8000-00000000d016',
    displayName: 'Dr. W. Chen',
    cases: 60,
    tooFew: false,
    firstTimePass: rate(57, 60, 0.93),
    openRemakes: 0,
  },
]

export function detail(over: Partial<DoctorDetail> = {}): DoctorDetail {
  return {
    id: LEE_ID,
    displayName: 'Dr. A. Lee',
    period: '90d',
    liveCases: 1,
    minCases: 20,
    labRates: { firstTimePass: 0.85, clearanceFlag: 0.15 },
    cases: 41,
    tooFew: false,
    firstTimePass: rate(25, 41, 0.69),
    clearanceFlag: rate(16, 41, 0.31),
    flagMix: {
      byType: [
        { type: 'CLEARANCE', count: 16 },
        { type: 'RX_CONFLICT', count: 2 },
      ],
      byMaterial: [
        { material: 'ZIRCONIA', flagged: 9, cases: 25 },
        { material: 'LITHIUM_DISILICATE', flagged: 7, cases: 16 },
      ],
    },
    responseMedianMin: 6.5,
    responses: 14,
    rescan: rate(9, 16, 0.6),
    remake: { clearance: rate(1, 30, 0.02), other: rate(0, 30, 0.01) },
    openRemakes: 0,
    prevented: {
      label: 'Estimate',
      usd: 84.81,
      formula:
        'rescans of clearance-flagged cases × remake rate after Proceed as is × average remake cost',
      inputs: [
        {
          name: 'Rescans of clearance-flagged cases',
          value: '9',
          source:
            "9 flagged cases rescanned and not then sent on as is (this dentist's cases scanned in the period)",
        },
        {
          name: 'Remake rate after Proceed as is',
          value: '7 ÷ 52 (≈ 13.5%)',
          source:
            '7 of 52 proceeded-after-flag cases were remade (lab history, synthetic)',
        },
        { name: 'Average remake cost', value: '$70', source: 'assumed' },
      ],
      rescans: 9,
      rate: 7 / 52,
      rateSource: { kind: 'lab', remade: 7, proceeded: 52 },
      costUsd: 70,
    },
    guaranteeCost: {
      label: 'Estimate',
      usd: 140,
      formula:
        '(remakes covered by the guarantee + remakes waived as goodwill) × average remake cost',
      inputs: [
        {
          name: 'Remakes covered by the guarantee',
          value: '1',
          source: "Lab decisions on remakes of this dentist's cases scanned in the period",
        },
        {
          name: 'Remakes waived as goodwill',
          value: '1',
          source: "Lab decisions on remakes of this dentist's cases scanned in the period",
        },
        { name: 'Average remake cost', value: '$70', source: 'assumed' },
      ],
      covered: 1,
      goodwill: 1,
      costUsd: 70,
      included: ['Remakes covered by the guarantee', 'Remakes waived as goodwill'],
      excluded: [
        'The share the lab absorbs on a Charged per policy remake (normal remake policy)',
      ],
    },
    nextStep: {
      kind: 'prep_reference',
      title: 'Prep-Along Facilitated Posterior Crown Preparation',
      url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6543926/',
      reason: null,
    },
    recentCases: [],
    ...over,
  }
}

const caseBase: CaseSummary = {
  id: '7d3a91c4-0000-4000-8000-000000000001',
  status: 'SHIPPED',
  toothFdi: 36,
  doctorName: 'Dr. A. Lee',
  doctorId: LEE_ID,
  guaranteeStatus: 'EXCLUDED',
  minClearanceMm: 0.6,
  thresholdMm: 1,
  qcError: null,
  approvalMode: 'AUTO_POLICY',
  createdAt: '2026-11-20T17:38:00.000Z',
  updatedAt: '2026-11-28T16:30:00.000Z',
  shippedAt: '2026-11-28T16:30:00.000Z',
  thresholdRangeMm: null,
  synthetic: true,
}

/** A flagged-then-shipped case, a passed one and a live case still waiting. */
export const recentCases: CaseSummary[] = [
  { ...caseBase, id: '758a8860-0000-4000-8000-000000000002', status: 'QC_FLAGGED', guaranteeStatus: 'NOT_APPLICABLE', shippedAt: null, synthetic: false },
  caseBase,
  { ...caseBase, id: '1342f26d-0000-4000-8000-000000000003', guaranteeStatus: 'ELIGIBLE', minClearanceMm: 1.65 },
]

/** A dentist under the minimum: counts only. */
export function tooFewDetail(): DoctorDetail {
  return detail({
    id: rows[1].id,
    displayName: 'Dr. P. Haddad',
    cases: 12,
    tooFew: true,
    firstTimePass: rate(10, 12),
    clearanceFlag: rate(2, 12),
    rescan: rate(1, 2),
    remake: { clearance: rate(0, 11), other: rate(0, 11) },
    nextStep: { kind: 'none', title: null, url: null, reason: 'too_few' },
  })
}
