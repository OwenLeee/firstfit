import type { ImageId } from '../src/manifest.ts'
import { escapeHtml, page } from './page.ts'

/**
 * How a thumbnail shows its screenshot in the 480 × 300 frame, anchored top left:
 * 'cover' scales it to fill the frame; a number draws it at that many CSS px per page px
 * (1 is the size it had in the app), so text in a wide section stays readable.
 */
export type ThumbView = 'cover' | number

const VIEWS: Partial<Record<ImageId, ThumbView>> = {
  'inside-engine': 'cover',
  'inside-event-log': 1,
  'inside-model': 1,
  'inside-approval': 1,
}

export function thumbView(id: ImageId): ThumbView {
  return VIEWS[id] ?? 'cover'
}

/** Screenshots are taken at device scale 2, so a page px is two image px. */
const SHOT_SCALE = 2

/** A 480 × 300 crop of one screenshot, anchored top left. */
export function thumbHtml(rawUrl: string, view: ThumbView = 'cover'): string {
  const style =
    view === 'cover'
      ? ''
      : ` class="actual" style="transform: scale(${view / SHOT_SCALE})"`
  return page('', `<img src="${escapeHtml(rawUrl)}" alt=""${style}>`, 'thumb')
}
