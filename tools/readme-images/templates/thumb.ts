import { escapeHtml, page } from './page.ts'

/** A 480 × 300 crop of one screenshot, anchored top left. */
export function thumbHtml(rawUrl: string): string {
  return page('', `<img src="${escapeHtml(rawUrl)}" alt="">`, 'thumb')
}
