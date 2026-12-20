import { join } from 'node:path'
import type { Browser, Locator, Page } from 'playwright'
import { STAGE, stageHtml } from '../templates/stage.ts'
import { FRAMES_DIR } from './paths.ts'

export type PartName = 'turn' | 'tap' | 'hold' | 'pass'
export interface Part {
  name: PartName
  frames: number
}

export const PARTS: readonly Part[] = [
  { name: 'turn', frames: 36 },
  { name: 'tap', frames: 36 },
  { name: 'hold', frames: 24 },
  { name: 'pass', frames: 48 },
]

const frames = (name: PartName) => PARTS.find((p) => p.name === name)!.frames

/** Frames the pointer takes to reach Rescan now. */
const TRAVEL_FRAMES = 14
/** Sideways drag per frame on the 3D view, in stage px: about 30° over the first part, half that after the rescan. */
const TURN_STEP = 1
const SLOW_TURN_STEP = 0.5
const PIN = /^\d+\.\d\d mm$/

export function frameFile(index: number): string {
  return `f${String(index).padStart(4, '0')}.png`
}

export interface OverviewContext {
  browser: Browser
  labUrl: string
  dentistUrl: string
  submitRescan: () => Promise<void>
  /** Called once the lab frame reads On hold, before submitRescan. */
  afterHold?: () => Promise<void>
}

interface Point {
  x: number
  y: number
}

async function centre(el: Locator): Promise<Point> {
  const box = await el.boundingBox()
  if (!box) throw new Error('An element the overview needs is not on the stage')
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/**
 * Records the overview as single screenshots of a stage holding the real lab and
 * dentist pages: the 3D view turns, the dentist taps Rescan now, the lab page goes
 * On hold by itself, then the rescan passes. Writes FRAMES_DIR/f0000.png onwards.
 */
export async function recordOverview(ctx: OverviewContext): Promise<void> {
  const context = await ctx.browser.newContext({ viewport: STAGE, deviceScaleFactor: 1 })
  const page = await context.newPage()
  // Served from the app's own origin, so the script can reach into both frames.
  const stageUrl = `${new URL(ctx.labUrl).origin}/__readme-stage`
  await page.route(stageUrl, (route) =>
    route.fulfill({ contentType: 'text/html', body: stageHtml(ctx.labUrl, ctx.dentistUrl) }),
  )
  await page.goto(stageUrl)
  const lab = page.frameLocator('#lab')
  const phone = page.frameLocator('#phone')
  const labPin = lab.getByRole('region', { name: 'Scan', exact: true }).getByText(PIN).first()

  await lab.getByRole('heading', { level: 1, name: /Clearance inspection report/ }).waitFor({ timeout: 30_000 })
  await labPin.waitFor({ timeout: 30_000 })
  await phone.getByRole('button', { name: /^Rescan now/ }).waitFor({ timeout: 30_000 })
  await phone.getByText(PIN).first().waitFor({ timeout: 30_000 })
  const flaggedPin = (await labPin.innerText()).trim()
  await scrollLabToReport(page)

  let index = 0
  const shoot = async () => {
    await settle(page, '#lab')
    await settle(page, '#phone')
    await page.screenshot({ path: join(FRAMES_DIR, frameFile(index)), animations: 'disabled' })
    index += 1
  }
  const pointer = (p: Point | null, down = false) =>
    page.evaluate(
      ({ p, down }) => {
        const el = document.getElementById('pointer')!
        el.style.display = p ? 'block' : 'none'
        if (p) el.style.transform = ''
        if (p) Object.assign(el.style, { left: `${p.x}px`, top: `${p.y}px` })
        el.classList.toggle('down', down)
      },
      { p, down },
    )

  // turn: drag the 3D view sideways a little per frame.
  const canvas = lab.getByRole('region', { name: 'Scan', exact: true }).locator('canvas').first()
  let at = await centre(canvas)
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  for (let i = 0; i < frames('turn'); i += 1) {
    at = { x: at.x + TURN_STEP, y: at.y }
    await page.mouse.move(at.x, at.y)
    await pointer(at, true)
    await shoot()
  }
  await page.mouse.up()

  // tap: the pointer travels to Rescan now, presses it, and the phone answers.
  const button = phone.getByRole('button', { name: /^Rescan now/ })
  const target = await centre(button)
  const from = at
  for (let i = 1; i <= TRAVEL_FRAMES; i += 1) {
    const t = i / TRAVEL_FRAMES
    const ease = t * t * (3 - 2 * t)
    await pointer({ x: from.x + (target.x - from.x) * ease, y: from.y + (target.y - from.y) * ease })
    await shoot()
  }
  await pointer(target, true)
  await page.mouse.click(target.x, target.y)
  await phone.getByRole('status').getByText(/rescan requested/i).waitFor({ timeout: 15_000 })
  // The pointer stays pressed for three frames, then is lifted away from the phone's answer.
  for (let i = TRAVEL_FRAMES; i < frames('tap'); i += 1) {
    await pointer(i < TRAVEL_FRAMES + 3 ? target : null, true)
    await shoot()
  }

  // hold: no frames until the lab page reads On hold by itself; the change is a cut.
  await pointer(null)
  await lab.getByText('On hold', { exact: true }).first().waitFor({ timeout: 60_000 })
  if (ctx.afterHold) await ctx.afterHold()
  await settle(page, '#lab')
  for (let i = 0; i < frames('hold'); i += 1) await shoot()

  // pass: the rescan arrives and passes; the phone is reloaded to show it.
  await ctx.submitRescan()
  await lab.getByText('QC passed', { exact: true }).first().waitFor({ timeout: 60_000 })
  await waitForNewPin(labPin, flaggedPin)
  await page.locator('#phone').evaluate((el) => (el as HTMLIFrameElement).contentWindow?.location.reload())
  await phone.getByRole('heading', { name: 'Rescan received, all good' }).waitFor({ timeout: 30_000 })
  await scrollLabToReport(page)
  const half = frames('pass') / 2
  at = await centre(canvas)
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  for (let i = 0; i < half; i += 1) {
    at = { x: at.x + SLOW_TURN_STEP, y: at.y }
    await page.mouse.move(at.x, at.y)
    await shoot()
  }
  await page.mouse.up()
  for (let i = half; i < frames('pass'); i += 1) await shoot()

  await context.close()
}

/** Scrolls the lab frame so the report heading is at the top; the app's top bar is not needed. */
async function scrollLabToReport(page: Page): Promise<void> {
  const frame = await (await page.locator('#lab').elementHandle())?.contentFrame()
  await frame?.evaluate(() => {
    const h1 = document.querySelector('h1')
    if (h1) window.scrollTo(0, h1.getBoundingClientRect().top + window.scrollY - 16)
  })
}

async function waitForNewPin(pin: Locator, old: string): Promise<void> {
  const until = Date.now() + 60_000
  while (Date.now() < until) {
    const now = (await pin.innerText().catch(() => old)).trim()
    if (now !== old && PIN.test(now)) return
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error('The lab frame did not draw the rescan measurement')
}

/** Two animation frames in one of the stage's frames, so its 3D view has drawn. */
async function settle(page: Page, selector: string): Promise<void> {
  const frame = await (await page.locator(selector).elementHandle())?.contentFrame()
  await frame?.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  )
}

