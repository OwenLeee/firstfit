import { join } from 'node:path'
import { chromium, type Browser, type Locator, type Page } from 'playwright'
import { writeFacts, type Facts } from './facts.ts'
import type { RawShotId } from './manifest.ts'
import { recordOverview } from './overview.ts'
import { emptyDirs, FRAMES_DIR, HTML_DIR, OUT_DIR, RAW_DIR } from './paths.ts'
import { checkReviewRow, getJson, preflight, WEB_URL, type CaseDetailDto, type CasePageDto, type StartCases } from './preflight.ts'

/** The narrowest width at which the case page keeps Scan, Measurement and Decision side by side without awkward wrapping. */
const LAB_VIEWPORT = { width: 1280, height: 900 }
const PHONE_VIEWPORT = { width: 390, height: 844 }
/** A narrower lab page for the event log, so its hash columns fit a thumbnail at a readable size. */
const EVENT_LOG_VIEWPORT = { width: 760, height: 900 }
/**
 * The case list for the step 2 row. From 641 to 800 px the list keeps all its columns and scrolls sideways;
 * at 640 px it shows each case as one row of its own (id, status, clearance) with nothing cut off.
 */
const REVIEW_LIST_VIEWPORT = { width: 640, height: 900 }
/** Space kept below the last section of a sheet shot, in CSS px. */
const SHEET_END_PAD = 32
/** Space kept around a section when it is shot on its own, in CSS px. */
const SECTION_PAD = 16
/** Words the step 2 header relies on: the form's material and the notes' own word for zirconia. */
const CONFLICT_WORDS = ['e.max', 'zirc']
const REMAKE_REASON = 'Too thin or perforated after adjustment'
const REMAKE_DECISION = 'Waived as goodwill'
const REMAKE_NOTE = 'Agreed with the practice as a one-off.'

/** Things worth knowing about a run that did not stop it, printed at the end. */
const notes: string[] = []

const mm = (v: number | null): string => {
  if (v === null) throw new Error('A measurement the images need is missing from the API')
  return v.toFixed(2)
}
const short = (id: string) => id.slice(0, 8)
const rawFile = (id: RawShotId) => join(RAW_DIR, `${id}.png`)

async function newPage(browser: Browser, viewport: { width: number; height: number }): Promise<Page> {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2 })
  return context.newPage()
}

/** Two animation frames, so a just-drawn WebGL frame is on screen. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  )
}

/** Opens a case page; reloads once if it is still on "Loading…" after five seconds. */
async function openCase(page: Page, id: string): Promise<void> {
  const heading = page.getByRole('heading', { level: 1, name: /Clearance inspection report/ })
  await page.goto(`${WEB_URL}/lab/cases/${id}`)
  try {
    await heading.waitFor({ timeout: 5_000 })
  } catch {
    notes.push(`case ${short(id)} still showed "Loading…" after 5 s; reloaded once`)
    await page.reload()
    await heading.waitFor({ timeout: 30_000 })
  }
}

/** Waits until the 3D view in `scope` shows its pin label with a measurement. */
async function waitForPin(page: Page, scope: Locator, value?: string): Promise<void> {
  const label = value ? scope.getByText(`${value} mm`, { exact: true }) : scope.getByText(/^\d+\.\d\d mm$/)
  await scope.locator('canvas').first().waitFor({ timeout: 30_000 })
  await label.first().waitFor({ timeout: 30_000 })
  await settle(page)
}

/** Page coordinates of an element, grown by `pad` and kept inside the page. */
async function pageBox(el: Locator, pad: number) {
  const r = await el.evaluate((node) => {
    const b = node.getBoundingClientRect()
    return { x: b.x + scrollX, y: b.y + scrollY, width: b.width, height: b.height, pageWidth: document.documentElement.scrollWidth }
  })
  const x = Math.max(0, r.x - pad)
  const y = Math.max(0, r.y - pad)
  return { x, y, width: Math.min(r.pageWidth, r.x + r.width + pad) - x, height: r.y + r.height + pad - y }
}

async function shotRegion(page: Page, el: Locator, id: RawShotId, pad = SECTION_PAD): Promise<void> {
  await el.scrollIntoViewIfNeeded()
  await settle(page)
  await page.screenshot({ path: rawFile(id), clip: await pageBox(el, pad), fullPage: true, animations: 'disabled' })
}

/** The lab's white sheet (the page content on the grey desk), drawn square so its corners show no desk. */
async function sheet(page: Page): Promise<Locator> {
  await page.addStyleTag({ content: '.shell { border-radius: 0 !important; }' })
  return page.locator('.shell')
}

/**
 * The lab's white sheet from its top to `pad` below the lowest of `ends`, the sections the shot ends with.
 * Starts at `from` instead of the sheet's top when given.
 */
async function shotSheet(page: Page, id: RawShotId, ends: Locator[], from?: Locator): Promise<void> {
  const box = await pageBox(await sheet(page), 0)
  const bottoms = await Promise.all(ends.map(async (el) => {
    const b = await pageBox(el, 0)
    return b.y + b.height
  }))
  const top = from ? (await pageBox(from, 0)).y : box.y
  const bottom = Math.min(box.y + box.height, Math.max(...bottoms) + SHEET_END_PAD)
  await page.evaluate(() => window.scrollTo(0, 0))
  await settle(page)
  await page.screenshot({
    path: rawFile(id),
    clip: { x: box.x, y: top, width: box.width, height: bottom - top },
    fullPage: true,
    animations: 'disabled',
  })
}

/** The first row of the case page: Scan, Measurement with Findings and guarantee under it, and Decision. */
function firstRow(page: Page): Locator[] {
  return ['Scan', 'Measurement', 'Findings and guarantee', 'Decision'].map((name) => region(page, name))
}

const region = (scope: Page | Locator, name: string) => scope.getByRole('region', { name, exact: true })

async function caseDetail(id: string): Promise<CaseDetailDto> {
  return getJson<CaseDetailDto>(`/api/cases/${id}`)
}

async function waitForStatus(id: string, status: CaseDetailDto['status'], timeoutMs = 90_000): Promise<CaseDetailDto> {
  const until = Date.now() + timeoutMs
  for (;;) {
    const detail = await caseDetail(id)
    if (detail.status === status) return detail
    if (Date.now() > until) throw new Error(`Case ${short(id)} did not reach ${status} (it is ${detail.status})`)
    await new Promise((r) => setTimeout(r, 500))
  }
}

/** The text of the <dd> after the <dt> with this label, first text only (not the paragraphs under it). */
async function definitionText(scope: Locator, term: string): Promise<string> {
  return scope.locator('dt', { hasText: new RegExp(`^${term}$`) }).first().evaluate((dt) => {
    const dd = dt.nextElementSibling
    const first = dd ? [...dd.childNodes].find((n) => (n.textContent ?? '').trim() !== '') : undefined
    return (first?.textContent ?? '').trim()
  })
}

async function countSynthetic(): Promise<number> {
  let synthetic = 0
  for (let page = 1; ; page += 1) {
    const res = await getJson<CasePageDto>(`/api/cases?view=all&pageSize=100&page=${page}`)
    synthetic += res.items.filter((c) => c.synthetic).length
    if (res.items.length === 0 || page * res.pageSize >= res.total) return synthetic
  }
}

/** The case list on the Needs review tab, on a narrower page of its own: the tab row and the conflict case's row. */
async function shotReviewRow(browser: Browser, conflictId: string): Promise<void> {
  const list = await newPage(browser, REVIEW_LIST_VIEWPORT)
  await list.goto(`${WEB_URL}/lab/cases`)
  const tabs = list.getByRole('tablist', { name: 'Case filter' })
  await tabs.getByRole('tab', { name: /^Needs review/ }).click()
  await tabs.getByRole('tab', { name: /^Needs review/, selected: true }).waitFor()
  const table = list.getByRole('table', { name: /^Cases/ })
  const links = table.getByRole('link')
  await links.filter({ hasText: short(conflictId) }).waitFor()
  checkReviewRow(await tabs.locator('[aria-selected="true"]').allInnerTexts(), await links.allInnerTexts(), short(conflictId))
  const scroll = await table.evaluate((t) => {
    const wrap = t.parentElement
    return wrap ? [wrap.scrollWidth, wrap.clientWidth] : [0, 0]
  })
  if (scroll[0]! > scroll[1]!) {
    throw new Error(`The Needs review list scrolls sideways at ${REVIEW_LIST_VIEWPORT.width} px (${scroll[0]} px of rows in ${scroll[1]} px), so the step 2 row would be cut off`)
  }
  // All rows when there are one or two, otherwise down to the conflict case's row.
  const rows = table.locator('tbody tr')
  const last = (await rows.count()) <= 2 ? table : rows.filter({ hasText: short(conflictId) })
  const sheetBox = await pageBox(await sheet(list), 0)
  const top = (await pageBox(tabs, SECTION_PAD)).y
  const end = await pageBox(last, SECTION_PAD)
  await list.evaluate(() => window.scrollTo(0, 0))
  await settle(list)
  await list.screenshot({
    path: rawFile('review-row'),
    clip: { x: sheetBox.x, y: top, width: sheetBox.width, height: end.y + end.height - top },
    fullPage: true,
    animations: 'disabled',
  })
  await list.close()
}

async function walk(browser: Browser, start: StartCases): Promise<Facts> {
  const { flagged, conflict, shipped } = start
  const lab = await newPage(browser, LAB_VIEWPORT)

  // 1. The open list, on the way to the case.
  await lab.goto(`${WEB_URL}/lab/cases`)
  await lab.getByRole('table', { name: /^Cases/ }).getByRole('link', { name: short(flagged.id) }).waitFor()

  // 2. The flagged case, before any dentist link is issued.
  await openCase(lab, flagged.id)
  const before = await caseDetail(flagged.id)
  await waitForPin(lab, region(lab, 'Scan'), mm(before.minClearanceMm))
  const flaggedText = await lab.locator('main').innerText()
  await shotSheet(lab, 'case-flag', firstRow(lab))
  await shotRegion(lab, region(lab, 'Scan').locator('canvas').first(), 'heatmap', 0)

  // 3. The conflict case from Needs review.
  await lab.goto(`${WEB_URL}/lab/cases`)
  await lab.getByRole('tab', { name: /^Needs review/ }).click()
  await shotReviewRow(browser, conflict.id)
  await lab.getByRole('table', { name: /^Cases/ }).getByRole('link', { name: short(conflict.id) }).click()
  await lab.getByRole('heading', { level: 1, name: /Clearance inspection report/ }).waitFor()
  const decision = region(lab, 'Decision')
  await decision.getByRole('button', { name: 'Send to dentist' }).waitFor({ timeout: 30_000 })
  // The step 2 header says "Form says e.max, notes say zirconia": the page must show both.
  const conflictText = await lab.locator('main').innerText()
  for (const word of CONFLICT_WORDS) {
    if (!conflictText.includes(word)) throw new Error(`The conflict case page does not show "${word}", which the step 2 header names`)
  }
  await shotRegion(lab, region(lab, 'Prescription'), 'rx-conflict')
  await shotRegion(lab, decision, 'review-draft')

  // 4. A dentist link for the flagged case, opened on a phone-sized page.
  const issuer = await newPage(browser, LAB_VIEWPORT)
  await openCase(issuer, flagged.id)
  await region(issuer, 'Decision').getByRole('button', { name: 'Issue new dentist link' }).click()
  const dentistUrl = await region(issuer, 'Decision').getByRole('link', { name: 'Open link' }).getAttribute('href')
  if (!dentistUrl) throw new Error('The Decision section showed no dentist link after "Issue new dentist link"')
  await issuer.close()
  const phone = await newPage(browser, PHONE_VIEWPORT)
  await phone.goto(dentistUrl)
  await phone.getByRole('button', { name: /^Rescan now/ }).waitFor()
  await waitForPin(phone, phone.locator('main'), mm(before.minClearanceMm))
  // From the top of the page to just below the three options.
  const options = await pageBox(phone.getByRole('group', { name: 'Your decision' }), 0)
  await phone.evaluate(() => window.scrollTo(0, 0))
  await settle(phone)
  await phone.screenshot({
    path: rawFile('dentist'),
    clip: { x: 0, y: 0, width: PHONE_VIEWPORT.width, height: options.y + options.height + 20 },
    fullPage: true,
    animations: 'disabled',
  })
  await phone.close()

  // 5. The overview: Rescan now, On hold, the rescan, QC passed.
  await recordOverview({
    browser,
    labUrl: `${WEB_URL}/lab/cases/${flagged.id}`,
    dentistUrl,
    afterHold: async () => {
      // What the lab sees once the answer arrives, on a page of its own (no dentist link shown).
      const answered = await newPage(browser, LAB_VIEWPORT)
      await openCase(answered, flagged.id)
      const section = region(answered, 'Decision')
      await section.getByText(/chosen by/).waitFor()
      await shotRegion(answered, section, 'decision-answered')
      await answered.close()
    },
    submitRescan: async () => {
      const portal = await newPage(browser, LAB_VIEWPORT)
      await portal.goto(`${WEB_URL}/portal`)
      await region(portal, 'Cases on hold')
        .getByRole('listitem')
        .filter({ hasText: short(flagged.id) })
        .getByRole('button', { name: 'Submit rescan' })
        .click()
      await waitForStatus(flagged.id, 'QC_PASSED')
      await portal.close()
    },
  })

  // 6. The flagged case, now passed.
  const after = await caseDetail(flagged.id)
  await openCase(lab, flagged.id)
  await lab.getByText('QC passed', { exact: true }).first().waitFor()
  await waitForPin(lab, region(lab, 'Scan'), mm(after.minClearanceMm))
  const passedText = await lab.locator('main').innerText()
  await shotSheet(lab, 'case-pass', firstRow(lab))
  const narrow = await newPage(browser, EVENT_LOG_VIEWPORT)
  await openCase(narrow, flagged.id)
  const log = region(narrow, 'Event log')
  await log.getByText('Chain verified').waitFor()
  await shotRegion(narrow, log, 'event-log', 12)
  await narrow.close()

  // 7. A remake on the newest shipped case, and the lab's decision.
  await lab.goto(`${WEB_URL}/lab/cases`)
  await lab.getByRole('tab', { name: 'Shipped' }).click()
  const shippedRows = lab.getByRole('table', { name: /^Cases/ }).getByRole('link')
  await lab.getByRole('tab', { name: 'Shipped', selected: true }).waitFor()
  await shippedRows.filter({ hasText: short(shipped.id) }).waitFor()
  if ((await shippedRows.first().innerText()).trim() !== short(shipped.id)) {
    throw new Error(`The newest shipped case on the page is not ${short(shipped.id)}`)
  }
  await shippedRows.first().click()
  await lab.getByRole('heading', { level: 1, name: /Clearance inspection report/ }).waitFor()
  await region(lab, 'Shipping').getByRole('button', { name: 'Log remake' }).click()
  const form = lab.getByRole('form', { name: 'Log remake' })
  await form.getByRole('combobox', { name: 'Reason' }).selectOption({ label: REMAKE_REASON })
  await form.getByRole('button', { name: 'Log remake' }).click()
  const remake = region(lab, 'Remake')
  await remake.getByRole('radio', { name: REMAKE_DECISION }).check()
  await remake.getByRole('textbox', { name: 'Note' }).fill(REMAKE_NOTE)
  await remake.getByRole('button', { name: 'Record decision' }).click()
  await remake.locator('dt', { hasText: /^Decision$/ }).waitFor()
  await waitForPin(lab, region(remake, 'Scan'))
  const remakeSuggestion = await definitionText(remake, 'Suggestion')
  const remakeDecision = await definitionText(remake, 'Decision')
  await shotRegion(lab, remake, 'remake')

  // 8. The dentist's page.
  await lab.goto(`${WEB_URL}/lab/doctors`)
  await lab.getByRole('link', { name: flagged.doctorName, exact: true }).click()
  await lab.getByRole('heading', { level: 1, name: flagged.doctorName }).waitFor()
  await lab.getByRole('tab', { name: 'Last 90 days' }).click()
  const estimates = lab.locator('[data-testid="estimate"]')
  await estimates.nth(1).waitFor()
  // The section that holds both estimates: from the top of the sheet to its end, in one shot.
  await estimates.first().evaluate((first) => first.closest('section:not([data-testid="estimate"])')?.setAttribute('data-readme-capture', 'estimates'))
  await shotSheet(lab, 'dentist-page', [lab.locator('[data-readme-capture="estimates"]')])

  const facts: Facts = {
    flaggedMinMm: mm(before.minClearanceMm),
    thresholdMm: mm(before.thresholdMm),
    material: before.materialName ?? '',
    rescanMinMm: mm(after.minClearanceMm),
    remakeSuggestion,
    remakeDecision,
    syntheticCaseCount: await countSynthetic(),
    scanSource: 'bits2bites',
  }
  if (!flaggedText.includes(facts.flaggedMinMm)) throw new Error(`The flagged page does not show ${facts.flaggedMinMm}`)
  if (!passedText.includes(facts.rescanMinMm)) throw new Error(`The passed page does not show ${facts.rescanMinMm}`)
  return facts
}

/** Walks the freshly seeded app and writes the raw screenshots and facts.json to RAW_DIR. */
export async function capture(): Promise<void> {
  const start = await preflight()
  // Only after preflight passed, so a refused run changes nothing.
  await emptyDirs(RAW_DIR, FRAMES_DIR, HTML_DIR, OUT_DIR)
  // Hardware WebGL on macOS: the 3D views draw about three times faster than in software.
  const args = process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : []
  const browser = await chromium.launch({ args })
  try {
    const facts = await walk(browser, start)
    await writeFacts(RAW_DIR, facts)
    console.log(`facts.json: ${JSON.stringify(facts)}`)
  } finally {
    await browser.close()
  }
  for (const note of notes) console.log(`note: ${note}`)
}
