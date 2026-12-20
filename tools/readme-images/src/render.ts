import { access, copyFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, type Page } from 'playwright'
import sharp from 'sharp'
import { architectureHtml } from '../templates/architecture.ts'
import { bannerHtml } from '../templates/banner.ts'
import { problemHtml } from '../templates/problem.ts'
import { stepData, stepHtml } from '../templates/step.ts'
import { thumbHtml, thumbView } from '../templates/thumb.ts'
import { LANES } from './arch.ts'
import { readFacts, type Facts } from './facts.ts'
import { FACTS_FILE, IMAGES, type ImageSpec, type RawShotId } from './manifest.ts'
import { emptyDirs, HTML_DIR, OUT_DIR, RAW_DIR } from './paths.ts'

const VIEWPORT_WIDTH = 1000
const SCALE = 2

function rawPath(id: RawShotId): string {
  return join(RAW_DIR, `${id}.png`)
}

function rawUrl(id: RawShotId): string {
  return pathToFileURL(rawPath(id)).href
}

/** Width over height of a raw screenshot. */
async function aspect(id: RawShotId): Promise<number> {
  const { width, height } = await sharp(rawPath(id)).metadata()
  if (!width || !height) throw new Error(`${rawPath(id)} has no size`)
  return width / height
}

/** The HTML document for one image. */
async function documentFor(spec: ImageSpec, facts: Facts): Promise<string> {
  switch (spec.template) {
    case 'banner':
      return bannerHtml(facts, rawUrl)
    case 'problem':
      return problemHtml()
    case 'step':
      return stepHtml(stepData(spec.id, facts), spec.raw.map(rawUrl), { aspects: await Promise.all(spec.raw.map(aspect)), raw: spec.raw })
    case 'thumb':
      return thumbHtml(rawUrl(spec.raw[0]!), thumbView(spec.id), spec.raw)
    case 'architecture':
      return architectureHtml(LANES)
  }
}

async function assertRawPresent(): Promise<void> {
  const needed = [...new Set(IMAGES.flatMap((i) => i.raw))]
  const absent: string[] = []
  for (const id of needed) {
    try {
      await access(rawPath(id))
    } catch {
      absent.push(rawPath(id))
    }
  }
  if (absent.length > 0) {
    throw new Error(
      `Raw screenshots missing:\n${absent.map((p) => `  ${p}`).join('\n')}\nRun \`pnpm --filter readme-images capture\` (or \`make readme-images\`) first.`,
    )
  }
}

/** Fails when Archivo did not load, so no image is ever drawn in a fallback font. */
async function assertFontLoaded(page: Page, id: string): Promise<void> {
  const status = await page.evaluate(async () => {
    await document.fonts.load('16px "Archivo Variable"')
    await document.fonts.ready
    const faces = [...document.fonts].filter((f) => f.family.replaceAll(/["']/g, '') === 'Archivo Variable')
    return faces.map((f) => f.status)
  })
  if (status.length === 0 || status.some((s) => s !== 'loaded')) {
    throw new Error(`${id}: Archivo did not load (${status.join(', ') || 'no face'})`)
  }
}

async function assertImagesLoaded(page: Page, id: string): Promise<void> {
  const broken = await page.evaluate(() =>
    [...document.images].filter((img) => !img.complete || img.naturalWidth === 0).map((img) => img.src),
  )
  if (broken.length > 0) throw new Error(`${id}: images did not load: ${broken.join(', ')}`)
}

/** Images kept in full colour because a palette bands their heatmap gradient. None so far. */
const FULL_COLOUR: ReadonlySet<string> = new Set<string>()

/** PNG with a 256-colour palette, or full colour for the images listed in FULL_COLOUR. */
async function compress(id: string, png: Buffer): Promise<{ data: Buffer; palette: boolean }> {
  if (FULL_COLOUR.has(id)) return { data: await sharp(png).png({ compressionLevel: 9 }).toBuffer(), palette: false }
  return { data: await sharp(png).png({ palette: true, quality: 90, effort: 10 }).toBuffer(), palette: true }
}

export async function renderAll(): Promise<void> {
  const facts = await readFacts(RAW_DIR)
  await assertRawPresent()
  await emptyDirs(OUT_DIR, HTML_DIR)

  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({
      viewport: { width: VIEWPORT_WIDTH, height: 800 },
      deviceScaleFactor: SCALE,
    })
    const page = await context.newPage()
    for (const spec of IMAGES) {
      const html = await documentFor(spec, facts)
      const htmlPath = join(HTML_DIR, `${spec.id}.html`)
      await writeFile(htmlPath, html)
      await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' })
      await assertFontLoaded(page, spec.id)
      await assertImagesLoaded(page, spec.id)
      const shot = await page.locator('#fig').screenshot({ animations: 'disabled' })
      const { data, palette } = await compress(spec.id, shot)
      await writeFile(join(OUT_DIR, spec.file), data)
      const meta = await sharp(data).metadata()
      console.log(`${spec.file}: ${meta.width}×${meta.height}, ${data.length} bytes${palette ? '' : ', full colour'}`)
    }
  } finally {
    await browser.close()
  }
  await copyFile(join(RAW_DIR, FACTS_FILE), join(OUT_DIR, FACTS_FILE))
}
