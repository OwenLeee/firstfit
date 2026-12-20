import { describe, expect, it } from 'vitest'
import type { Facts } from '../src/facts.ts'
import { IMAGES } from '../src/manifest.ts'
import { bannerHtml } from '../templates/banner.ts'
import { escapeHtml } from '../templates/page.ts'
import { problemHtml } from '../templates/problem.ts'
import { stepData, stepHtml } from '../templates/step.ts'
import { thumbHtml, thumbView } from '../templates/thumb.ts'

const facts: Facts = {
  flaggedMinMm: '0.60',
  thresholdMm: '1.00',
  material: 'Zirconia',
  rescanMinMm: '1.20',
  remakeSuggestion: 'Charge per policy (50%)',
  remakeDecision: 'Waived as goodwill',
  syntheticCaseCount: 2001,
  scanSource: 'bits2bites',
}

describe('step data', () => {
  it('fills step 1 from the facts', () => {
    expect(stepData('step-1-measured', facts).aside).toBe('0.60 mm against 1.00 mm required')
  })
  it('fills step 4 from the facts', () => {
    expect(stepData('step-4-pass', facts).caption).toBe('Rescan measured at 1.20 mm')
  })
  it('fills step 5 from the facts', () => {
    expect(stepData('step-5-remake', facts).aside).toBe('Charge per policy (50%) suggested · waived as goodwill')
  })
  it('rounds the case count in step 6', () => {
    expect(stepData('step-6-dentist-page', facts).aside).toBe('Synthetic history, about 2,000 cases')
    expect(stepData('step-6-dentist-page', { ...facts, syntheticCaseCount: 12_351 }).aside).toBe(
      'Synthetic history, about 12,400 cases',
    )
  })
  it('gives steps 2 and 3 their pair ratios and step 6 a stack', () => {
    expect(stepData('step-2-rx', facts)).toMatchObject({ layout: 'pair', pairRatio: [1.75, 1], stamp: 'hold' })
    expect(stepData('step-3-dentist', facts)).toMatchObject({ layout: 'pair', pairRatio: [1.6, 1], leftStack: 2 })
    expect(stepData('step-3-dentist', facts).stamp).toBeUndefined()
    expect(stepData('step-6-dentist-page', facts).layout).toBe('stack')
  })
  it('rejects a non-step id', () => {
    expect(() => stepData('banner', facts)).toThrow()
  })
})

describe('templates', () => {
  it('puts both banner figures and the credit in the banner', () => {
    const html = bannerHtml(facts, (id) => `raw/${id}.png`)
    for (const s of ['0.60', '1.00', 'Zirconia needs', 'Bits2Bites dataset (CC BY-NC-SA 4.0)', 'raw/heatmap.png']) {
      expect(html).toContain(s)
    }
  })
  it('escapes text from the app', () => {
    const html = stepHtml({ ...stepData('step-5-remake', { ...facts, remakeSuggestion: '<b>x</b>' }) }, ['a.png'])
    expect(html).not.toContain('<b>x</b>')
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;')
  })
  it('escapes quotes and ampersands', () => {
    expect(escapeHtml(`a & "b" 'c'`)).toBe('a &amp; &quot;b&quot; &#39;c&#39;')
  })
  it('puts one image per raw shot in a step', () => {
    const html = stepHtml(stepData('step-2-rx', facts), ['one.png', 'two.png'])
    expect(html).toContain('src="one.png"')
    expect(html).toContain('src="two.png"')
  })
  it('stacks two shots on the left of step 3 and crops the phone on the right', () => {
    const html = stepHtml(stepData('step-3-dentist', facts), ['list.png', 'answer.png', 'phone.png'])
    expect(html).toMatch(/<div class="stack"><img[^>]*list\.png[^>]*><img[^>]*answer\.png[^>]*><\/div><div class="crop"><img[^>]*phone\.png/)
  })
  it('draws app sections in thumbnails at their own size and the heatmap to fill', () => {
    expect(thumbView('inside-engine')).toBe('cover')
    for (const id of ['inside-event-log', 'inside-model', 'inside-approval'] as const) expect(thumbView(id)).toBe(1)
    expect(thumbHtml('x.png', 1)).toContain('transform: scale(0.5)')
    expect(thumbHtml('x.png')).not.toContain('style="transform')
  })
  it('wraps every figure in #fig', () => {
    const docs = [bannerHtml(facts, String), problemHtml(), thumbHtml('x.png'), stepHtml(stepData('step-1-measured', facts), ['a.png'])]
    for (const d of docs) {
      expect(d).toMatch(/^<!doctype html>/i)
      expect(d).toContain('id="fig"')
    }
  })
  it('numbers the three problem cards', () => {
    const html = problemHtml()
    for (const s of ['01', '02', '03', 'Found too late', 'Every fix costs', 'No record of the choice']) expect(html).toContain(s)
  })
  it('has no banned wording in any template', () => {
    const all = [
      bannerHtml(facts, String),
      problemHtml(),
      ...IMAGES.filter((i) => i.template === 'step').map((i) => stepHtml(stepData(i.id, facts), i.raw)),
    ].join(' ')
    expect(all).not.toMatch(/\bfault\b|\bliable\b|dentist error/i)
  })
})
