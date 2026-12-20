import { SCAN_CREDIT } from './credit.ts'
import { escapeHtml } from './page.ts'

/** Size of the stage, in CSS px; each frame is one screenshot of it at scale 1. */
export const STAGE = { width: 1000, height: 620 }
/** Height the two pages are centred in; the strip below it holds the scan credit. */
const PAGES_HEIGHT = 600
/**
 * Layout size of each page inside its frame, and the scale it is drawn at. The lab page is
 * laid out at 1,000 px, the narrowest width with the Scan beside the Measurement, and only its
 * content column is shown: `cropLeft` and `cropWidth` are layout px. The script scrolls it to
 * the report heading.
 */
export const LAB_FRAME = { width: 1000, height: 806, scale: 0.68, cropLeft: 40, cropWidth: 920 }
export const PHONE_FRAME = { width: 390, height: 760, scale: 0.72 }

const BEZEL = 8

/**
 * One page holding the lab case page and the dentist page side by side, plus a
 * pointer the script moves (screenshots do not show the mouse), and the scan credit along the bottom.
 * Nothing else typed: every other word on the stage comes from the two pages.
 */
export function stageHtml(labUrl: string, dentistUrl: string): string {
  const lab = { w: LAB_FRAME.cropWidth * LAB_FRAME.scale, h: LAB_FRAME.height * LAB_FRAME.scale }
  const phone = { w: PHONE_FRAME.width * PHONE_FRAME.scale, h: PHONE_FRAME.height * PHONE_FRAME.scale }
  const gap = (STAGE.width - lab.w - phone.w - 2 * BEZEL) / 3
  const top = (PAGES_HEIGHT - lab.h) / 2
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><style>
* { box-sizing: border-box; margin: 0; }
html, body { width: ${STAGE.width}px; height: ${STAGE.height}px; overflow: hidden; background: #e3e5e8; }
.win { position: absolute; overflow: hidden; }
.win iframe { border: 0; transform-origin: 0 0; display: block; background: #fff; }
#lab-win { left: ${gap}px; top: ${top}px; width: ${lab.w}px; height: ${lab.h}px; box-shadow: 0 0 0 1px #d4d7dc; }
#lab { width: ${LAB_FRAME.width}px; height: ${LAB_FRAME.height}px;
  transform: translateX(${-LAB_FRAME.cropLeft * LAB_FRAME.scale}px) scale(${LAB_FRAME.scale}); }
#phone-win { left: ${gap * 2 + lab.w}px; top: ${top - BEZEL}px; width: ${phone.w + 2 * BEZEL}px; height: ${phone.h + 2 * BEZEL}px;
  padding: ${BEZEL}px; background: #1b1c1f; border-radius: 22px; }
#phone-win > div { width: ${phone.w}px; height: ${phone.h}px; overflow: hidden; border-radius: 14px; background: #fff; }
#phone { width: ${PHONE_FRAME.width}px; height: ${PHONE_FRAME.height}px; transform: scale(${PHONE_FRAME.scale}); }
#credit { position: absolute; left: 0; right: 0; bottom: 6px; text-align: center;
  font: 13px/16px -apple-system, 'Helvetica Neue', Arial, sans-serif; color: #5d6068; }
#pointer { position: absolute; left: 0; top: 0; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 50%;
  background: rgba(10, 10, 10, .35); border: 2px solid #fff; box-shadow: 0 0 0 1px rgba(10, 10, 10, .6);
  display: none; pointer-events: none; z-index: 2; }
#pointer.down { transform: scale(.75); background: rgba(10, 10, 10, .6); }
</style></head><body>
<div class="win" id="lab-win"><iframe id="lab" src="${escapeHtml(labUrl)}"></iframe></div>
<div class="win" id="phone-win"><div><iframe id="phone" src="${escapeHtml(dentistUrl)}"></iframe></div></div>
<p id="credit">${SCAN_CREDIT}</p>
<div id="pointer"></div>
</body></html>
`
}
