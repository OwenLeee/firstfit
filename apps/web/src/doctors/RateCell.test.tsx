import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { RateCell } from './RateCell'

const text = (el: HTMLElement) => el.textContent?.replace(/\s+/g, ' ').trim()

describe('RateCell', () => {
  it('shows k of n with the adjusted rate', () => {
    const { container } = render(
      <RateCell rate={{ k: 8, n: 10, raw: 0.8, adjusted: 0.8367 }} tooFew={false} />,
    )
    expect(text(container)).toBe('8 of 10 · adjusted 83.7%')
  })

  it('shows a dash with n = 0, never NaN or 0%', () => {
    const { container } = render(
      <RateCell rate={{ k: 0, n: 0, raw: null, adjusted: null }} tooFew={false} />,
    )
    expect(text(container)).toBe('— n = 0')
    expect(container.textContent).not.toMatch(/NaN|Infinity|%/)
  })

  it('shows counts only when there are too few cases', () => {
    const { container } = render(
      <RateCell rate={{ k: 8, n: 10, raw: 0.8, adjusted: null }} tooFew />,
    )
    expect(text(container)).toBe('8 of 10')
  })

  it('shows the raw rate when there is nothing to adjust toward', () => {
    const { container } = render(
      <RateCell rate={{ k: 3, n: 4, raw: 0.75, adjusted: null }} tooFew={false} />,
    )
    expect(text(container)).toBe('3 of 4 · 75.0%')
  })
})
