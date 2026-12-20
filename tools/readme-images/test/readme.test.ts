import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readFacts } from '../src/facts.ts'
import { ALL_FILES } from '../src/manifest.ts'
import { PUBLISH_DIR, REPO_ROOT } from '../src/paths.ts'

interface Img {
  src: string
  alt: string
}

/** Every <img> tag and ![alt](src) image in markdown text, with its alt text. */
function imagesIn(text: string): Img[] {
  const out: Img[] = []
  for (const tag of text.matchAll(/<img\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const attrs = new Map<string, string>()
    for (const a of tag[1]!.matchAll(/([^\s=/>"']+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
      attrs.set(a[1]!.toLowerCase(), (a[2] ?? a[3] ?? a[4])!)
    }
    out.push({ src: attrs.get('src') ?? '', alt: attrs.get('alt') ?? '' })
  }
  for (const m of text.matchAll(/!\[([^\]]*)\]\(\s*([^\s)]+)[^)]*\)/g)) out.push({ src: m[2]!, alt: m[1]! })
  return out
}

const readme = readFileSync(join(REPO_ROOT, 'README.md'), 'utf8')

const imgs = imagesIn(readme)
const local = imgs.filter((i) => !/^https?:/.test(i.src))
const alt = (name: string): string => local.find((i) => i.src.endsWith(`/${name}`))?.alt ?? ''

describe('README', () => {
  it('uses every published image exactly once, and nothing else from docs/readme', () => {
    expect(local.map((i) => i.src).sort()).toEqual(
      ALL_FILES.filter((f) => f !== 'facts.json')
        .map((f) => `docs/readme/${f}`)
        .sort(),
    )
  })

  it('finds every image file on disk', () => {
    for (const i of local) expect(existsSync(join(REPO_ROOT, i.src)), i.src).toBe(true)
  })

  it('gives every image alt text of at least 20 characters', () => {
    for (const i of imgs.filter((x) => !x.src.includes('badge.svg'))) {
      expect(i.alt.length, i.src).toBeGreaterThanOrEqual(20)
    }
  })

  it('quotes the measurements the images show', async () => {
    const f = await readFacts(PUBLISH_DIR)
    expect(alt('step-1-measured.png')).toContain(`${f.flaggedMinMm} mm`)
    expect(alt('step-1-measured.png')).toContain(`${f.thresholdMm} mm`)
    expect(alt('step-4-pass.png')).toContain(`${f.rescanMinMm} mm`)
    expect(alt('banner.png')).toContain(`${f.flaggedMinMm} mm`)
    expect(alt('banner.png')).toContain(`${f.thresholdMm} mm`)
    expect(alt('overview.gif')).toContain(`${f.flaggedMinMm} mm`)
    expect(alt('overview.gif')).toContain(`${f.rescanMinMm} mm`)
  })

  it('names the remake suggestion and the decision in the app\'s words', async () => {
    const f = await readFacts(PUBLISH_DIR)
    expect(alt('step-5-remake.png')).toContain(f.remakeSuggestion)
    expect(alt('step-5-remake.png')).toContain(f.remakeDecision)
  })

  it('uses only markup GitHub keeps', () => {
    expect(readme).not.toMatch(/\sstyle=|\sclass=|```mermaid|<script|<video/)
  })

  it('keeps the six steps in order under How it works', () => {
    expect([...readme.matchAll(/^### (\d)\. /gm)].map((m) => m[1])).toEqual(['1', '2', '3', '4', '5', '6'])
  })

  it('has the sections a reader looks for', () => {
    for (const h of [
      '## The problem',
      '## How it works',
      '## What is inside',
      '## Architecture',
      '## Repository layout',
      '## Run it locally',
      '## Docs',
    ]) {
      expect(readme).toContain(`\n${h}\n`)
    }
  })

  it('avoids blame wording', () => {
    expect(readme).not.toMatch(/\bfault\b|\bliable\b|dentist error/i)
  })

  it('uses only the figures the app produced in this run, in prose and alt text', async () => {
    const f = await readFacts(PUBLISH_DIR)
    const allowed = new Set([f.flaggedMinMm, f.thresholdMm, f.rescanMinMm])
    const figures = [...readme.matchAll(/(\d+\.\d\d)\s*mm/g)].map((m) => m[1]!)
    expect(figures.length).toBeGreaterThan(0)
    for (const figure of figures) expect(allowed, `${figure} mm`).toContain(figure)
  })

  it('rounds the generated case count to the nearest hundred wherever it says "about N cases"', async () => {
    const f = await readFacts(PUBLISH_DIR)
    const expected = (Math.round(f.syntheticCaseCount / 100) * 100).toLocaleString('en-US')
    const counts = [...readme.matchAll(/about ([\d,]+)[^.\n]*?cases/gi)].map((m) => m[1]!)
    expect(counts.length).toBeGreaterThan(0)
    for (const n of counts) expect(n).toBe(expected)
  })
})
