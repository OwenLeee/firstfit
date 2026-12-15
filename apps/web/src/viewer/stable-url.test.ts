import { describe, expect, it } from 'vitest'
import { keepUrlWhileSameFile } from './stable-url'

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
