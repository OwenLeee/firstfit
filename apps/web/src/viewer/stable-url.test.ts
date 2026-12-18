import { describe, expect, it } from 'vitest'
import { keepUrlWhileSameFile, resolveStableUrl } from './stable-url'

const signed = (fileId: string | null, sig: string) => ({
  fileId,
  url: fileId ? `http://minio/${fileId}?X-Amz-Signature=${sig}` : null,
})

describe('keepUrlWhileSameFile', () => {
  it('keeps the previous URL when only the signature changed', () => {
    const prev = signed('heatmap-1', 'aaa')
    expect(keepUrlWhileSameFile(prev, signed('heatmap-1', 'bbb'))).toBe(prev)
  })

  it('switches to the new URL when the file changed', () => {
    const next = signed('heatmap-2', 'bbb')
    expect(keepUrlWhileSameFile(signed('heatmap-1', 'aaa'), next)).toBe(next)
  })

  it('takes the first URL once a file appears', () => {
    const next = signed('heatmap-1', 'aaa')
    expect(keepUrlWhileSameFile(signed(null, ''), next)).toBe(next)
    expect(keepUrlWhileSameFile(undefined, next)).toBe(next)
  })

  it('keeps the previous value while there is still no file', () => {
    // The hook stores the result in state; a fresh object here would re-render forever.
    const prev = signed(null, '')
    expect(keepUrlWhileSameFile(prev, signed(null, ''))).toBe(prev)
  })

  it('drops the URL when the file disappears', () => {
    const next = signed(null, '')
    expect(keepUrlWhileSameFile(signed('heatmap-1', 'aaa'), next)).toBe(next)
  })
})

describe('resolveStableUrl', () => {
  it('keeps the old URL for the same file when nothing failed', () => {
    const kept = signed('heatmap-1', 'aaa')
    expect(resolveStableUrl(kept, signed('heatmap-1', 'bbb'), null)).toBe(kept)
  })

  it('replaces a failed URL only once a different one arrives', () => {
    const stale = signed('heatmap-1', 'aaa')
    const failed = stale.url
    // The refetch has not landed yet: the same stale URL is not "fresh".
    expect(resolveStableUrl(stale, signed('heatmap-1', 'aaa'), failed)).toBe(stale)
    expect(resolveStableUrl(stale, signed(null, ''), failed)).toBe(stale)
    const fresh = signed('heatmap-1', 'bbb')
    const accepted = resolveStableUrl(stale, fresh, failed)
    expect(accepted).toBe(fresh)
    // Afterwards the new URL is stable again, even with the failure recorded.
    expect(resolveStableUrl(accepted, signed('heatmap-1', 'ccc'), failed)).toBe(
      fresh,
    )
  })
})
