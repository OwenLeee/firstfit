import { describe, expect, it } from 'vitest'
import type { Facts } from '../src/facts.ts'
import { IMAGES, showsScan } from '../src/manifest.ts'
import { SCAN_CREDIT } from '../templates/credit.ts'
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
  it('gives steps 2 and 3 their pair ratios and step 6 a single shot', () => {
    expect(stepData('step-2-rx', facts)).toMatchObject({ layout: 'pair', pairRatio: [1.75, 1], fillColumns: true, cellShots: [2, 1], stamp: 'hold' })
    expect(stepData('step-3-dentist', facts)).toMatchObject({ layout: 'pair', pairRatio: 'match-heights' })
    expect(stepData('step-3-dentist', facts).stamp).toBeUndefined()
    expect(stepData('step-6-dentist-page', facts).layout).toBe('single')
  })
  it('rejects a non-step id', () => {
    expect(() => stepData('banner', facts)).toThrow()
  })
})

describe('scan credit', () => {
  it('knows which raw shots show the scan', () => {
    expect(showsScan(['case-flag'])).toBe(true)
    expect(showsScan(['heatmap'])).toBe(true)
    expect(showsScan(['rx-conflict', 'review-draft'])).toBe(false)
    expect(showsScan(['rx-conflict', 'review-row', 'review-draft'])).toBe(false)
    expect(showsScan(['decision-answered', 'dentist'])).toBe(false)
  })
  it('puts the credit in every step and thumbnail whose shots show the scan, and in no other', () => {
    for (const i of IMAGES.filter((x) => x.template === 'step' || x.template === 'thumb')) {
      const html =
        i.template === 'step'
          ? stepHtml(stepData(i.id, facts), i.raw.map((r) => `${r}.png`), { aspects: i.raw.map(() => 1), raw: i.raw })
          : thumbHtml(`${i.raw[0]}.png`, thumbView(i.id), i.raw)
      expect(html.includes(SCAN_CREDIT), i.id).toBe(showsScan(i.raw))
    }
    const scanned = IMAGES.filter((i) => showsScan(i.raw)).map((i) => i.id)
    expect(scanned).toEqual(['banner', 'step-1-measured', 'step-4-pass', 'step-5-remake', 'inside-engine'])
  })
  it('keeps the credit in the banner', () => {
    expect(bannerHtml(facts, String)).toContain(SCAN_CREDIT)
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
    const html = stepHtml(stepData('step-2-rx', facts), ['one.png', 'two.png', 'three.png'])
    expect(html).toContain('src="one.png"')
    expect(html).toContain('src="two.png"')
    expect(html).toContain('src="three.png"')
  })
  it('puts the step 2 shots in two white cells so the columns end level, the first two stacked in the left cell', () => {
    const html = stepHtml(stepData('step-2-rx', facts), ['one.png', 'two.png', 'three.png'])
    expect(html).toMatch(
      /<div class="pair filled"[^>]*><div class="cell stack"><img[^>]*one\.png[^>]*><img[^>]*two\.png[^>]*><\/div><div class="cell"><img[^>]*three\.png[^>]*><\/div><\/div>/,
    )
  })
  it('stacks two shots in one cell with no credit line when neither shows the scan', () => {
    const raw = ['rx-conflict', 'review-row', 'review-draft'] as const
    const html = stepHtml(stepData('step-2-rx', facts), raw.map((r) => `${r}.png`), { raw })
    expect(html.match(/<div class="cell[^"]*">/g)).toHaveLength(2)
    expect(html).toMatch(/<div class="cell stack"><img[^>]*rx-conflict\.png[^>]*><img[^>]*review-row\.png[^>]*><\/div>/)
    expect(html).not.toContain(SCAN_CREDIT)
    expect(html).not.toContain('class="credit"')
  })
  it('refuses a step whose shots do not match its cells', () => {
    expect(() => stepHtml(stepData('step-2-rx', facts), ['one.png', 'two.png'])).toThrow(/3 shots/)
  })
  it('sizes the step 3 columns by the shots\' aspect ratios so both end at the same height', () => {
    const html = stepHtml(stepData('step-3-dentist', facts), ['answer.png', 'phone.png'], { aspects: [0.62, 0.53] })
    expect(html).toContain('grid-template-columns: 0.62fr 0.53fr')
    expect(html).toMatch(/<div class="pair"[^>]*><img[^>]*answer\.png[^>]*><img[^>]*phone\.png/)
    expect(() => stepHtml(stepData('step-3-dentist', facts), ['answer.png', 'phone.png'])).toThrow(/aspect ratio/)
  })
  it('draws app sections in thumbnails at their own size, the event log across and the heatmap to fill', () => {
    expect(thumbView('inside-engine')).toBe('cover')
    expect(thumbView('inside-event-log')).toBe('width')
    for (const id of ['inside-model', 'inside-approval'] as const) expect(thumbView(id)).toBe(1)
    expect(thumbHtml('x.png', 1)).toContain('transform: scale(0.5)')
    expect(thumbHtml('x.png', 'width')).toContain('class="across"')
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
      ...IMAGES.filter((i) => i.template === 'step').map((i) => stepHtml(stepData(i.id, facts), i.raw, { aspects: i.raw.map(() => 1) })),
    ].join(' ')
    expect(all).not.toMatch(/\bfault\b|\bliable\b|dentist error/i)
  })
})
