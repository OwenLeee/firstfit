import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT } from '../src/paths.ts'
import { deadLinks, deadLinksIn, headingSlugs } from '../src/markdown-links.ts'

/** Every Markdown file git tracks, relative to the repo root. */
const markdownFiles: string[] = execFileSync('git', ['ls-files', '-z', '--', '*.md'], { cwd: REPO_ROOT, encoding: 'utf8' })
  .split('\0')
  .filter((f) => f !== '' && existsSync(join(REPO_ROOT, f)))

describe('relative links in the markdown files', () => {
  it('reads every tracked Markdown file, apps included', () => {
    for (const f of ['README.md', 'apps/api/README.md', 'apps/web/DESIGN.md', 'docs/limits.md']) expect(markdownFiles).toContain(f)
  })

  it.each(markdownFiles)('%s has no dead relative link', (file) => {
    expect(deadLinks(join(REPO_ROOT, file))).toEqual([])
  })

  it('finds a dead file link and a dead anchor in a fixture', () => {
    const target = '# Limits\n\n## The event log\n'
    const source = [
      '[gone](./missing.md)',
      '[ok](./limits.md#the-event-log)',
      '[bad anchor](./limits.md#no-such-heading)',
      '[web](https://example.com/x.md#y)',
      '```',
      '[in a fence](./also-missing.md)',
      '```',
    ].join('\n')
    const found = deadLinksIn(source, '/repo/docs/index.md', (path) =>
      path === '/repo/docs/limits.md' ? target : undefined,
    )
    expect(found.map((d) => d.kind)).toEqual(['missing-file', 'missing-anchor'])
    expect(found.map((d) => d.target)).toEqual(['./missing.md', './limits.md#no-such-heading'])
  })

  it('compares anchors case by case, as browsers do', () => {
    const text = '# Title\n\n## Run it locally\n\n[ok](#run-it-locally)\n[wrong case](#Run-It-Locally)\n'
    const found = deadLinksIn(text, '/repo/README.md', () => undefined)
    expect(found).toEqual([{ target: '#Run-It-Locally', kind: 'missing-anchor' }])
  })

  it('finds dead targets in every link form', () => {
    const forms = [
      '[double](./a.md "title")',
      "[single](./b.md 'title')",
      '[paren](./c.md (title))',
      '[ref][r]',
      '[r]: ./d.md',
      '[angled ref]: <./e e.md>',
      '<img alt="a > b" src="./f.png">',
      '<img src=./g.png alt=x>',
      '<a title=\'x > y\' href="./h.md">h</a>',
      '[angle](<./i i.md>)',
      '![image](./j.png)',
      '<img alt="src=./not-a-target.png" src="./k.png">',
    ].join('\n')
    const found = deadLinksIn(forms, '/repo/docs/index.md', () => undefined, () => false)
    expect(found.map((d) => d.target)).toEqual([
      './a.md', './b.md', './c.md', './i i.md', './j.png', './d.md', './e e.md', './f.png', './g.png', './h.md', './k.png',
    ])
  })

  it('slugs headings the way GitHub does', () => {
    const slugs = headingSlugs('# Evals\n## What it does end to end\n## `make seed`, again!\n## Evals\n')
    expect(slugs).toEqual(new Set(['evals', 'what-it-does-end-to-end', 'make-seed-again', 'evals-1']))
  })

  it('the moved sections exist', () => {
    for (const f of ['docs/synthetic-history.md', 'docs/evals.md', 'docs/limits.md', 'docs/development.md']) {
      expect(existsSync(join(REPO_ROOT, f)), f).toBe(true)
    }
    const dev = readFileSync(join(REPO_ROOT, 'docs/development.md'), 'utf8')
    for (const h of ['## Seeding', '## AI mode', '## Tests', '## Contracts', '## README images']) {
      expect(dev).toContain(h)
    }
  })
})
