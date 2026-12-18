import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ClearanceLine } from './ClearanceLine'

const line = (c: Parameters<typeof ClearanceLine>[0]['c']) =>
  render(<ClearanceLine c={c} />).container.textContent

describe('ClearanceLine', () => {
  it('shows the threshold applied once the material is known', () => {
    expect(
      line({ minClearanceMm: 1.2, thresholdMm: 1, thresholdRangeMm: null }),
    ).toBe('Min clearance 1.20 mm · threshold 1.00 mm')
  })

  it('says the threshold depends on the material while it is unresolved', () => {
    expect(
      line({
        minClearanceMm: 1.2,
        thresholdMm: 1,
        thresholdRangeMm: { min: 1, max: 1.5 },
      }),
    ).toBe(
      'Min clearance 1.20 mm · Threshold depends on material (1.00 to 1.50 mm)',
    )
  })

  it('shows one value when every possible material has the same threshold', () => {
    expect(
      line({
        minClearanceMm: null,
        thresholdMm: 1,
        thresholdRangeMm: { min: 1.5, max: 1.5 },
      }),
    ).toBe('Min clearance — · threshold 1.50 mm')
  })
})
