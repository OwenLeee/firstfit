import { describe, expect, it } from 'vitest'
import { lastPage, pageRange } from './page-range'

describe('pageRange', () => {
  it('names the items on a page, the last one partial', () => {
    expect(pageRange('Cases', { page: 2, pageSize: 20, total: 23 })).toBe(
      'Cases 21–23 of 23',
    )
  })

  it('groups thousands', () => {
    expect(pageRange('Cases', { page: 1, pageSize: 20, total: 2003 })).toBe(
      'Cases 1–20 of 2,003',
    )
    expect(pageRange('Cases', { page: 51, pageSize: 20, total: 2003 })).toBe(
      'Cases 1,001–1,020 of 2,003',
    )
  })

  it('has one page when there is nothing', () => {
    expect(lastPage(0, 20)).toBe(1)
  })
})
