import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT } from '../src/paths.ts'
import { deadLinks, deadLinksIn, headingSlugs } from '../src/markdown-links.ts'

function markdownUnder(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...markdownUnder(path))
    else if (entry.name.endsWith('.md')) out.push(path)
  }
  return out
}

const markdownFiles: string[] = [
  join(REPO_ROOT, 'README.md'),
  ...markdownUnder(join(REPO_ROOT, 'docs')),
  join(REPO_ROOT, 'data', 'README.md'),
  join(REPO_ROOT, 'tools', 'readme-images', 'README.md'),
]
  .filter((f) => existsSync(f))
  .map((f) => relative(REPO_ROOT, f))

describe('relative links in the markdown files', () => {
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
