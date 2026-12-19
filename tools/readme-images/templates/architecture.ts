import type { ArchBox, ArchLane } from '../src/arch.ts'
import { escapeHtml, page } from './page.ts'

/** Escapes text and draws `backticked` parts as code. */
function richText(s: string): string {
  return escapeHtml(s).replaceAll(/`([^`]+)`/g, '<code>$1</code>')
}

function box(b: ArchBox): string {
  const num = b.step ? `<span class="num">${b.step}</span>` : ''
  return `<div class="box${b.dashed ? ' dashed' : ''}"><b>${num}${escapeHtml(b.title)}</b>${richText(b.text)}</div>`
}

function wires(lane: ArchLane): string {
  if (!lane.wires?.length) return ''
  return `<div class="wire">${lane.wires.map((w) => `<span><i>${escapeHtml(w.slice(0, 1))}</i>${escapeHtml(w.slice(1).trim())}</span>`).join('')}</div>`
}

function lane(l: ArchLane, fullWidth: boolean): string {
  const solid = l.boxes.filter((b) => !b.dashed)
  const columns = fullWidth && solid.length === 2 ? '1.3fr 1fr' : `repeat(${solid.length}, 1fr)`
  return `<div class="lane"><span class="lt">${escapeHtml(l.label)}<em>${escapeHtml(l.tech)}</em></span><div class="boxes" style="grid-template-columns: ${columns}">${solid.map(box).join('')}</div>${wires(l)}</div>`
}

/**
 * The first two lanes run full width, one above the other; the rest sit side by side
 * below them. Dashed boxes are drawn under their lane, outside it.
 */
export function architectureHtml(lanes: readonly ArchLane[]): string {
  const stacked = lanes.slice(0, 2).map((l) => lane(l, true)).join('')
  const side = lanes.slice(2)
  const outside = side.map((l) => `<div>${l.boxes.filter((b) => b.dashed).map(box).join('')}</div>`)
  const outsideRow = outside.some((o) => o !== '<div></div>') ? `<div class="outside">${outside.join('')}</div>` : ''
  return page(
    'arch',
    `<div class="title"><b>FirstFit, as built</b><span>Everything runs locally · Postgres and MinIO in Docker</span></div>
    ${stacked}
    <div class="lanes2" style="grid-template-columns: repeat(${side.length}, 1fr)">${side.map((l) => lane(l, false)).join('')}</div>
    ${outsideRow}`,
  )
}
