import type { Facts } from '../src/facts.ts'
import type { ImageId } from '../src/manifest.ts'
import { escapeHtml, page } from './page.ts'

export { escapeHtml }

export interface StepData {
  num: 1 | 2 | 3 | 4 | 5 | 6
  /** Bold text in the header strip. */
  caption: string
  /** Right-hand text in the header strip. */
  aside: string
  stamp?: 'flag' | 'hold' | 'pass'
  layout: 'single' | 'pair' | 'stack'
  /** Grid column ratio for 'pair'. */
  pairRatio?: [number, number]
  /**
   * For 'pair': how many shots the left column stacks (default 1). When more than one,
   * the last shot fills the right column and is cropped from the top to the left column's height.
   */
  leftStack?: number
}

function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1)
}

function aboutCount(n: number): string {
  return (Math.round(n / 100) * 100).toLocaleString('en-US')
}

export function stepData(id: ImageId, facts: Facts): StepData {
  switch (id) {
    case 'step-1-measured':
      return {
        num: 1,
        caption: 'Measured as soon as the scan arrives',
        aside: `${facts.flaggedMinMm} mm against ${facts.thresholdMm} mm required`,
        stamp: 'flag',
        layout: 'single',
      }
    case 'step-2-rx':
      return {
        num: 2,
        caption: 'Form says e.max, notes say zirconia',
        aside: 'waits in Needs review',
        stamp: 'hold',
        layout: 'pair',
        pairRatio: [1.75, 1],
      }
    case 'step-3-dentist':
      return {
        num: 3,
        caption: 'One tap, with the consequence on the button',
        aside: 'Rescan now · Proceed as is · Call me',
        layout: 'pair',
        pairRatio: [1.6, 1],
        leftStack: 2,
      }
    case 'step-4-pass':
      return {
        num: 4,
        caption: `Rescan measured at ${facts.rescanMinMm} mm`,
        aside: 'FirstFit Guaranteed',
        stamp: 'pass',
        layout: 'single',
      }
    case 'step-5-remake':
      return {
        num: 5,
        caption: "Suggestion, evidence and the lab's own decision",
        aside: `${facts.remakeSuggestion} suggested · ${lowerFirst(facts.remakeDecision)}`,
        layout: 'single',
      }
    case 'step-6-dentist-page':
      return {
        num: 6,
        caption: 'Counts first, estimates labelled',
        aside: `Synthetic history, about ${aboutCount(facts.syntheticCaseCount)} cases`,
        layout: 'stack',
      }
    default:
      throw new Error(`${id} is not a step image`)
  }
}

const STAMP_LABEL = { flag: 'Flag', hold: 'Hold', pass: 'Pass' } as const

export function stepHtml(data: StepData, rawUrls: string[]): string {
  const stamp = data.stamp ? `<span class="stamp ${data.stamp}">${STAMP_LABEL[data.stamp]}</span>` : ''
  const shots = rawUrls.map((u) => `<img class="shot" src="${escapeHtml(u)}" alt="">`)
  let body: string
  if (data.layout === 'pair') {
    const [a, b] = data.pairRatio ?? [1, 1]
    const columns = `grid-template-columns: ${a}fr ${b}fr`
    const left = data.leftStack ?? 1
    if (left > 1) {
      const leftShots = shots.slice(0, left).join('')
      const right = shots.slice(left).join('')
      body = `<div class="pair cropped" style="${columns}"><div class="stack">${leftShots}</div><div class="crop">${right}</div></div>`
    } else {
      body = `<div class="pair" style="${columns}">${shots.join('')}</div>`
    }
  } else if (data.layout === 'stack') {
    body = `<div class="stack">${shots.join('')}</div>`
  } else {
    body = shots.join('')
  }
  return page(
    'step',
    `<div class="head"><span class="num">${data.num}</span><span class="cap">${escapeHtml(data.caption)}</span><span class="aside">${stamp}<span>${escapeHtml(data.aside)}</span></span></div>${body}`,
  )
}
