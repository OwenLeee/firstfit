import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkReviewRow, checkStartState, scanSource, type CaseSummaryDto, type ShippedCase } from '../src/preflight.ts'

let n = 0
function c(overrides: Partial<CaseSummaryDto> = {}): CaseSummaryDto {
  n += 1
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    status: 'AWAITING_DECISION',
    toothFdi: 36,
    doctorName: 'Dr. A. Lee',
    doctorId: 'd1',
    guaranteeStatus: 'NOT_APPLICABLE',
    minClearanceMm: 0.6004,
    thresholdMm: 1,
    qcError: null,
    approvalMode: 'AUTO_POLICY',
    createdAt: '2026-12-19T10:00:00.000Z',
    updatedAt: '2026-12-19T10:00:00.000Z',
    shippedAt: null,
    thresholdRangeMm: null,
    synthetic: false,
    ...overrides,
  }
}

const flagged = () => c()
const conflict = () => c({ status: 'PENDING_REVIEW', doctorName: 'Dr. M. Novak', doctorId: 'd2' })
const shipped = (overrides: Partial<ShippedCase> = {}): ShippedCase => ({
  ...c({ status: 'SHIPPED', synthetic: true, guaranteeStatus: 'EXCLUDED', shippedAt: '2026-11-28T22:30:00.000Z' }),
  remake: null,
  ...overrides,
})

function seeded() {
  const f = flagged()
  const r = conflict()
  const s = shipped()
  // The open view holds the history's open cases too; they are synthetic.
  const history = c({ synthetic: true, doctorName: 'Dr. A. Lee', status: 'AWAITING_DECISION' })
  return { open: [r, f, history], review: [r], s, f, r }
}

describe('checkStartState', () => {
  it('accepts the state straight after a seed', () => {
    const { open, review, s, f, r } = seeded()
    expect(checkStartState(open, review, s)).toEqual({ flagged: f, conflict: r, shipped: s })
  })

  it('refuses when the flagged case is already on hold', () => {
    const { review, s, r } = seeded()
    const open = [r, c({ status: 'ON_HOLD' })]
    expect(() => checkStartState(open, review, s)).toThrow(/^Not a freshly seeded database: .*Dr\. A\. Lee/)
  })

  it('refuses when the flagged case has passed', () => {
    const { review, s, r } = seeded()
    const open = [r, c({ status: 'QC_PASSED', minClearanceMm: 1.2 })]
    expect(() => checkStartState(open, review, s)).toThrow(/^Not a freshly seeded database: .*Dr\. A\. Lee/)
  })

  it('refuses when the open view has two live cases for Dr. A. Lee', () => {
    const { open, review, s } = seeded()
    expect(() => checkStartState([...open, flagged()], review, s)).toThrow(
      /^Not a freshly seeded database: .*2 live open cases for Dr\. A\. Lee/,
    )
  })

  it('refuses when no conflict case waits in review', () => {
    const { s, f } = seeded()
    expect(() => checkStartState([f], [], s)).toThrow(/^Not a freshly seeded database: .*Dr\. M\. Novak/)
  })

  it('refuses when the newest shipped case is not the synthetic one', () => {
    const { open, review } = seeded()
    expect(() => checkStartState(open, review, shipped({ synthetic: false }))).toThrow(
      /^Not a freshly seeded database: .*shipped/,
    )
    expect(() => checkStartState(open, review, shipped({ doctorName: 'Dr. I. Petrov' }))).toThrow(
      /^Not a freshly seeded database: .*shipped/,
    )
    expect(() => checkStartState(open, review, undefined)).toThrow(/^Not a freshly seeded database: .*shipped/)
  })

  it('refuses when the newest shipped case already has a remake', () => {
    const { open, review } = seeded()
    const withRemake = shipped({ remake: { id: 'r1' } as ShippedCase['remake'] })
    expect(() => checkStartState(open, review, withRemake)).toThrow(/^Not a freshly seeded database: .*remake/)
  })
})

describe('scanSource', () => {
  let tmp: string | undefined
  afterEach(() => {
    if (tmp) rmSync(tmp, { recursive: true, force: true })
  })

  it('refuses when the real scan is not downloaded', () => {
    tmp = mkdtempSync(join(tmpdir(), 'readme-images-scan-'))
    expect(() => scanSource(tmp!)).toThrow(/data\/cases\/b2b-flagged/)
  })
})

describe('checkReviewRow', () => {
  it('passes when the Needs review tab is selected and lists the conflict case', () => {
    expect(() => checkReviewRow(['Needs review (1)'], ['3f2a9c01'], '3f2a9c01')).not.toThrow()
    expect(() => checkReviewRow(['Needs review'], ['aa11bb22', '3f2a9c01'], '3f2a9c01')).not.toThrow()
  })
  it('names the tab when another one is selected', () => {
    expect(() => checkReviewRow(['Open'], ['3f2a9c01'], '3f2a9c01')).toThrow(/Needs review.*Open/)
    expect(() => checkReviewRow([], ['3f2a9c01'], '3f2a9c01')).toThrow(/Needs review.*none/)
  })
  it('names the case when its row is not on the tab', () => {
    expect(() => checkReviewRow(['Needs review (1)'], ['aa11bb22'], '3f2a9c01')).toThrow(/3f2a9c01.*aa11bb22/)
    expect(() => checkReviewRow(['Needs review'], [], '3f2a9c01')).toThrow(/3f2a9c01/)
  })
})
