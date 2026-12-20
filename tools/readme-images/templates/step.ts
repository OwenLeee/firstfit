import type { Facts } from '../src/facts.ts'
import { showsScan, type ImageId, type RawShotId } from '../src/manifest.ts'
import { creditLine } from './credit.ts'
import { escapeHtml, page } from './page.ts'

export { escapeHtml }

interface StepData {
  num: 1 | 2 | 3 | 4 | 5 | 6
  /** Bold text in the header strip. */
  caption: string
  /** Right-hand text in the header strip. */
  aside: string
  stamp?: 'flag' | 'hold' | 'pass'
  layout: 'single' | 'pair'
  /**
   * Grid column ratio for 'pair'. 'match-heights' sizes each column by its shot's width over height,
   * so both shots are drawn at the same height and the columns end level.
   */
  pairRatio?: [number, number] | 'match-heights'
  /** For 'pair': both shots top-aligned in white cells of equal height, so a shorter shot has white under it, not the desk. */
  fillColumns?: boolean
  /** For 'pair': how many shots each column holds, in order; shots in one column are stacked at its full width. One each by default. */
  cellShots?: [number, number]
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
        fillColumns: true,
        cellShots: [2, 1],
      }
    case 'step-3-dentist':
      return {
        num: 3,
        caption: 'One tap, with the consequence on the button',
        aside: 'Rescan now · Proceed as is · Call me',
        layout: 'pair',
        pairRatio: 'match-heights',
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
        layout: 'single',
      }
    default:
      throw new Error(`${id} is not a step image`)
  }
}

const STAMP_LABEL = { flag: 'Flag', hold: 'Hold', pass: 'Pass' } as const

interface StepShots {
  /** Each shot's width over height, needed when the pair ratio is 'match-heights'. */
  aspects?: number[]
  /** The raw shots the URLs come from; when one shows the scan, the sheet ends with the scan credit. */
  raw?: readonly RawShotId[]
}

export function stepHtml(data: StepData, rawUrls: string[], { aspects = [], raw = [] }: StepShots = {}): string {
  const stamp = data.stamp ? `<span class="stamp ${data.stamp}">${STAMP_LABEL[data.stamp]}</span>` : ''
  const shots = rawUrls.map((u) => `<img class="shot" src="${escapeHtml(u)}" alt="">`)
  let body: string
  if (data.layout === 'pair') {
    let ratio: [number, number]
    if (data.pairRatio === 'match-heights') {
      const [a, b] = aspects
      if (a === undefined || b === undefined) throw new Error('A pair with matching heights needs the aspect ratio of both shots')
      ratio = [a, b]
    } else {
      ratio = data.pairRatio ?? [1, 1]
    }
    const [first, second] = data.cellShots ?? [1, 1]
    if (shots.length !== first + second) throw new Error(`Step ${data.num} needs ${first + second} shots, got ${shots.length}`)
    const columns = [shots.slice(0, first), shots.slice(first)]
    const cells = columns.map((col) => {
      if (col.length === 1 && !data.fillColumns) return col[0]!
      const cls = col.length > 1 ? 'cell stack' : 'cell'
      return `<div class="${cls}">${col.join('')}</div>`
    })
    const fill = data.fillColumns ? ' filled' : ''
    body = `<div class="pair${fill}" style="grid-template-columns: ${ratio[0]}fr ${ratio[1]}fr">${cells.join('')}</div>`
  } else {
    body = shots.join('')
  }
  if (showsScan(raw)) body += creditLine()
  return page(
    'step',
    `<div class="head"><span class="num">${data.num}</span><span class="cap">${escapeHtml(data.caption)}</span><span class="aside">${stamp}<span>${escapeHtml(data.aside)}</span></span></div>${body}`,
  )
}
