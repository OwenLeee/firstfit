import { describe, expect, it } from 'vitest'
import { ALL_FILES, IMAGES } from '../src/manifest.ts'

describe('manifest', () => {
  it('lists 13 images with unique ids and files named after them', () => {
    expect(IMAGES).toHaveLength(13)
    expect(new Set(IMAGES.map((i) => i.id)).size).toBe(13)
    for (const i of IMAGES) expect(i.file).toBe(`${i.id}.png`)
  })

  it('gives thumbnails 150 kB and full-width images 500 kB', () => {
    for (const i of IMAGES) expect(i.maxBytes).toBe(i.template === 'thumb' ? 150_000 : 500_000)
  })

  it('names every published file once', () => {
    expect(ALL_FILES).toHaveLength(15)
    expect(new Set(ALL_FILES).size).toBe(15)
    expect(ALL_FILES).toContain('overview.gif')
    expect(ALL_FILES).toContain('facts.json')
  })
})
