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

  it('takes step 3 from the answered decision and the phone, and step 6 from one shot', () => {
    expect(IMAGES.find((i) => i.id === 'step-3-dentist')?.raw).toEqual(['decision-answered', 'dentist'])
    expect(IMAGES.find((i) => i.id === 'step-6-dentist-page')?.raw).toEqual(['dentist-page'])
    expect(new Set(IMAGES.flatMap((i) => i.raw)).size).toBe(11)
  })

  it('takes step 2 from the Prescription, the Needs review row and the Decision, in that order', () => {
    expect(IMAGES.find((i) => i.id === 'step-2-rx')?.raw).toEqual(['rx-conflict', 'review-row', 'review-draft'])
  })

  it('names every published file once', () => {
    expect(ALL_FILES).toHaveLength(15)
    expect(new Set(ALL_FILES).size).toBe(15)
    expect(ALL_FILES).toContain('overview.gif')
    expect(ALL_FILES).toContain('facts.json')
  })
})
