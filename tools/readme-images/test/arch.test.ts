import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LANES, mermaidNodeIds } from '../src/arch.ts'
import { REPO_ROOT } from '../src/paths.ts'
import { architectureHtml } from '../templates/architecture.ts'

const md = readFileSync(join(REPO_ROOT, 'docs/architecture.md'), 'utf8')

describe('architecture image', () => {
  it('reads the node ids of the first diagram', () => {
    expect(mermaidNodeIds(md).sort()).toEqual([
      'Anthropic', 'Dentist', 'Domain', 'Geo', 'Http', 'Lab', 'Metrics', 'Minio', 'Msg', 'Pg', 'Proxy', 'Rx', 'Sse', 'Workers',
    ])
  })

  it('reads only the first diagram and leaves subgraph ids out', () => {
    const text = [
      '```mermaid',
      'flowchart LR',
      '  subgraph Outer["Outer box"]',
      '    A["a<br/>x"] -- "label" --> B[(b)]',
      '    C{c} -.-> A',
      '  end',
      '  B --> Outer',
      '```',
      '```mermaid',
      'flowchart LR',
      '  Z --> Y',
      '```',
    ].join('\n')
    expect(mermaidNodeIds(text).sort()).toEqual(['A', 'B', 'C'])
  })

  it('covers every node of the diagram with a box', () => {
    const covered = new Set(LANES.flatMap((l) => l.boxes.flatMap((b) => b.stands)))
    expect(mermaidNodeIds(md).filter((id) => !covered.has(id))).toEqual([])
  })

  it('names no node the diagram does not have', () => {
    const ids = new Set(mermaidNodeIds(md))
    expect(LANES.flatMap((l) => l.boxes.flatMap((b) => b.stands)).filter((id) => !ids.has(id))).toEqual([])
  })

  it('numbers boxes only with steps 1, 2, 3 and 5, once each', () => {
    expect(LANES.flatMap((l) => l.boxes).map((b) => b.step).filter(Boolean).sort()).toEqual([1, 2, 3, 5])
  })

  it('draws every box title and the title strip', () => {
    const html = architectureHtml(LANES)
    expect(html).toContain('FirstFit, as built')
    expect(html).toContain('Everything runs locally · Postgres and MinIO in Docker')
    for (const box of LANES.flatMap((l) => l.boxes)) expect(html).toContain(box.title)
    expect(html).toContain('<code>AI_MODE=live</code>')
  })
})
