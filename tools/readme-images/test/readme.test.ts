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
const makefile = readFileSync(join(REPO_ROOT, 'Makefile'), 'utf8')

/** The text of each `### N.` step: from its heading to the next heading of any level. */
function stepSections(text: string): Map<string, string> {
  const out = new Map<string, string>()
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^### (\d)\. /.exec(lines[i]!)
    if (!m) continue
    let j = i + 1
    while (j < lines.length && !/^#{1,6} /.test(lines[j]!)) j += 1
    out.set(m[1]!, lines.slice(i + 1, j).join('\n'))
  }
  return out
}

/** Code in fenced blocks and inline code spans. */
function codeIn(text: string): string[] {
  const fenced = [...text.matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)].map((m) => m[1]!)
  const withoutFenced = text.replace(/^```[^\n]*\n[\s\S]*?^```/gm, '')
  const inline = [...withoutFenced.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!)
  return [...fenced, ...inline]
}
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

  it('shows each step its own image and no other', () => {
    const steps = stepSections(readme)
    expect([...steps.keys()]).toEqual(['1', '2', '3', '4', '5', '6'])
    for (const [n, text] of steps) {
      const srcs = imagesIn(text).map((i) => i.src)
      expect(srcs, `step ${n}`).toHaveLength(1)
      expect(srcs[0], `step ${n}`).toMatch(new RegExp(`^docs/readme/step-${n}-`))
    }
  })

  it('ends with the code notice, then the Bits2Bites credit and its licence', () => {
    const [notice, credit] = readme.trimEnd().split('\n\n').slice(-2) as [string, string]
    expect(notice).toContain('© 2026 Owen Lee. All rights reserved.')
    expect(notice).toContain('not open source')
    expect(credit).toContain('[Bits2Bites dataset](https://ditto.ing.unimore.it/bits2bites)')
    expect(credit).toContain('[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)')
    expect(credit).toContain('simulated')
    expect(credit).toContain('(data/README.md#citations)')
  })

  it('links to a Citations heading that exists', () => {
    expect(readFileSync(join(REPO_ROOT, 'data/README.md'), 'utf8')).toMatch(/^#+ Citations$/m)
  })

  it('names only make targets the Makefile has', () => {
    const targets = new Set([...makefile.matchAll(/^([a-z][\w-]*):/gm)].map((m) => m[1]!))
    const used = codeIn(readme).flatMap((code) => [...code.matchAll(/(?:^|\s|&&\s*)make ([a-z][\w-]*)/gm)].map((m) => m[1]!))
    expect(used.length).toBeGreaterThan(0)
    for (const t of used) expect(targets, `make ${t}`).toContain(t)
  })
})
