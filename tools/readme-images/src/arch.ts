/** One box in the architecture image, and the Mermaid nodes of docs/architecture.md it stands for. */
export interface ArchBox {
  title: string
  /** Body text; `backticks` are drawn as code. */
  text: string
  /** The README step this box carries out, drawn as a numbered disc. */
  step?: 1 | 2 | 3 | 5
  /** Node ids in the first Mermaid diagram of docs/architecture.md. */
  stands: string[]
  /** Drawn dashed, outside its lane: not part of what runs locally. */
  dashed?: boolean
}

export interface ArchLane {
  label: string
  tech: string
  boxes: ArchBox[]
  /** Labels on the connections leaving the lane, each starting with ↓ or ↑. */
  wires?: string[]
}

export const LANES: readonly ArchLane[] = [
  {
    label: 'apps/web',
    tech: 'React, Vite, React Three Fiber',
    boxes: [
      { title: 'Scanner portal', step: 1, stands: ['Lab', 'Proxy'], text: "Sends a scan and an Rx, as a clinic's scanner would. Submits rescans." },
      { title: 'Lab console', step: 5, stands: ['Lab', 'Proxy'], text: 'Case list, 3D heatmap, review queue, remakes, dentist pages.' },
      { title: 'Dentist page', step: 3, stands: ['Dentist'], text: 'Phone-sized, opened from a link. Three options, one tap.' },
    ],
    wires: ['↓ REST, typed client', '↑ live updates (SSE)', '↓ link token'],
  },
  {
    label: 'apps/api',
    tech: 'NestJS, Prisma, pg-boss',
    boxes: [
      {
        title: 'Case state machine and event log',
        stands: ['Http', 'Domain', 'Metrics', 'Sse'],
        text: "One writer changes a case's status, under a lock, and appends a hash-chained event. Policies, guarantee status, remakes and dentist metrics read from it.",
      },
      {
        title: 'Background jobs',
        step: 2,
        stands: ['Workers'],
        text: 'Ingest, clearance check, Rx extraction, message draft. Queued in Postgres.',
      },
    ],
    wires: ['↓ SQL', '↓ scan files, presigned URLs', '↓ HTTP'],
  },
  {
    label: 'data',
    tech: 'Docker Compose',
    boxes: [
      { title: 'PostgreSQL', stands: ['Pg'], text: 'Cases, events, decisions, remakes, job queue.' },
      { title: 'MinIO (S3)', stands: ['Minio'], text: 'Scans and heatmap meshes. Browsers read them through presigned URLs.' },
    ],
  },
  {
    label: 'services/engine',
    tech: 'Python, FastAPI',
    boxes: [
      { title: 'Geometry', stands: ['Geo'], text: 'Clearance with libigl; writes the heatmap mesh.' },
      { title: 'Language tasks', stands: ['Rx', 'Msg'], text: 'Rx extraction and message drafts. Mock or live.' },
      {
        title: 'Anthropic API, live mode only',
        stands: ['Anthropic'],
        dashed: true,
        text: 'Called only when `AI_MODE=live`. Mock mode needs no network.',
      },
    ],
    wires: ['↓ HTTPS'],
  },
]

const IDENT = /^[A-Za-z_][\w-]*$/

/** Node ids of the first ```mermaid block, with subgraph ids left out. */
export function mermaidNodeIds(markdown: string): string[] {
  const block = /```mermaid\n([\s\S]*?)```/.exec(markdown)
  if (!block) return []
  const subgraphs = new Set<string>()
  const ids = new Set<string>()
  for (const raw of block[1]!.split('\n')) {
    const line = raw.trim()
    if (line === '' || line.startsWith('%%') || line === 'end' || /^(flowchart|graph)\b/.test(line)) continue
    if (line.startsWith('subgraph ')) {
      const id = /^subgraph\s+([A-Za-z_][\w-]*)/.exec(line)?.[1]
      if (id) subgraphs.add(id)
      continue
    }
    if (/^(classDef|class|style|linkStyle|click|direction)\b/.test(line)) continue
    const bare = line
      .replaceAll(/"[^"]*"/g, ' ')
      .replaceAll(/\|[^|]*\|/g, ' ')
      .replaceAll(/\[\([^)]*\)\]|\(\([^)]*\)\)|\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ')
      .replaceAll(/[<]?[-=.]+[->ox]?[-=.]*>?/g, ' ')
      .replaceAll(/[&;]/g, ' ')
    for (const token of bare.split(/\s+/)) {
      if (IDENT.test(token)) ids.add(token)
    }
  }
  return [...ids].filter((id) => !subgraphs.has(id))
}
