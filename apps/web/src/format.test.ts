import { describe, expect, it } from 'vitest'
import { formatElapsed } from './format'

describe('formatElapsed', () => {
  it('formats minutes and seconds', () => {
    expect(formatElapsed(160_000)).toBe('2 min 40 s')
  })
  it('formats seconds alone', () => {
    expect(formatElapsed(45_000)).toBe('45 s')
  })
  it('formats hours and zero-padded minutes', () => {
    expect(formatElapsed(3_780_000)).toBe('1 h 03 min')
  })
  it('clamps negative durations', () => {
    expect(formatElapsed(-5)).toBe('0 s')
  })
})
