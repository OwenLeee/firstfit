import type { Facts } from '../src/facts.ts'
import type { RawShotId } from '../src/manifest.ts'
import { SCAN_CREDIT } from './credit.ts'
import { escapeHtml as e, page } from './page.ts'

export function bannerHtml(facts: Facts, rawUrl: (id: RawShotId) => string): string {
  return page(
    'banner',
    `<div>
      <p class="eyebrow">Chairside scan check for dental labs</p>
      <p class="bt">FirstFit</p>
      <p class="tag">Check the crown prep while the patient is still in the chair</p>
      <p class="credit"><span class="nb">${SCAN_CREDIT}</span>, real intra-oral scan with a simulated prep</p>
    </div>
    <div class="sheet">
      <img src="${e(rawUrl('heatmap'))}" alt="">
      <div class="kpis">
        <div><small>Min clearance</small><b class="flag">${e(facts.flaggedMinMm)}<span>mm</span></b></div>
        <div><small>${e(facts.material)} needs</small><b>${e(facts.thresholdMm)}<span>mm</span></b></div>
      </div>
    </div>`,
  )
}
