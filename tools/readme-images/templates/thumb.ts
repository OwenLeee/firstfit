import { showsScan, type ImageId, type RawShotId } from '../src/manifest.ts'
import { creditLine } from './credit.ts'
import { escapeHtml, page } from './page.ts'

/**
 * How a thumbnail shows its screenshot in the 480 × 300 frame, anchored top left unless it is 'cover':
 * 'cover' scales it to fill the frame, placed so the heatmap's pin is in it (base.css); 'width' scales it to the frame's width, showing all of it across;
 * a number draws it at that many CSS px per page px (1 is the size it had in the app),
 * so text in a wide section stays readable.
 */
type ThumbView = 'cover' | 'width' | number

const VIEWS: Partial<Record<ImageId, ThumbView>> = {
  'inside-engine': 'cover',
  'inside-event-log': 'width',
  'inside-model': 1,
  'inside-approval': 1,
}

export function thumbView(id: ImageId): ThumbView {
  return VIEWS[id] ?? 'cover'
}

/** Screenshots are taken at device scale 2, so a page px is two image px. */
const SHOT_SCALE = 2

/** A 480 × 300 crop of one screenshot, with the scan credit when `raw` shows the scan. */
export function thumbHtml(rawUrl: string, view: ThumbView = 'cover', raw: readonly RawShotId[] = []): string {
  const style =
    view === 'cover'
      ? ''
      : view === 'width'
        ? ' class="across"'
        : ` class="actual" style="transform: scale(${view / SHOT_SCALE})"`
  const credit = showsScan(raw) ? creditLine() : ''
  return page('', `<img src="${escapeHtml(rawUrl)}" alt=""${style}>${credit}`, 'thumb')
}
