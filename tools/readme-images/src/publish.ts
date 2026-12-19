import { copyFile, mkdir, mkdtemp, readdir, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { ALL_FILES, FOLDER_MAX_BYTES, IMAGES, OVERVIEW } from './manifest.ts'

export interface BudgetProblem {
  file: string
  reason: 'missing' | 'too-large'
  bytes?: number
  maxBytes?: number
}

/** Name used for the whole published folder in a folder-size problem. */
const FOLDER_LABEL = 'docs/readme'

function maxBytesFor(file: string): number | undefined {
  if (file === OVERVIEW.file) return OVERVIEW.maxBytes
  return IMAGES.find((i) => i.file === file)?.maxBytes
}

async function sizeOf(path: string): Promise<number | undefined> {
  try {
    const s = await stat(path)
    return s.isFile() ? s.size : undefined
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw err
  }
}

/** Checks that every published file exists in outDir and keeps to its own limit and the folder limit. */
export async function checkBudget(
  outDir: string,
  limits: { folderMaxBytes: number } = { folderMaxBytes: FOLDER_MAX_BYTES },
): Promise<BudgetProblem[]> {
  const problems: BudgetProblem[] = []
  let total = 0
  for (const file of ALL_FILES) {
    const bytes = await sizeOf(join(outDir, file))
    if (bytes === undefined) {
      problems.push({ file, reason: 'missing' })
      continue
    }
    total += bytes
    const maxBytes = maxBytesFor(file)
    if (maxBytes !== undefined && bytes > maxBytes) {
      problems.push({ file, reason: 'too-large', bytes, maxBytes })
    }
  }
  if (total > limits.folderMaxBytes) {
    problems.push({ file: FOLDER_LABEL, reason: 'too-large', bytes: total, maxBytes: limits.folderMaxBytes })
  }
  return problems
}

function explain(p: BudgetProblem): string {
  return p.reason === 'missing' ? `${p.file}: missing` : `${p.file}: too-large (${p.bytes} bytes, limit ${p.maxBytes})`
}

function isImage(file: string): boolean {
  const ext = extname(file).toLowerCase()
  return ext === '.png' || ext === '.gif'
}

/**
 * Publishes outDir to publishDir only if the whole set passes checkBudget.
 * The new files are first copied into a temporary folder beside publishDir, so a
 * failure while copying leaves publishDir untouched. Then each managed file is
 * renamed into place and any other PNG or GIF left in publishDir is removed.
 */
export async function publish(outDir: string, publishDir: string): Promise<void> {
  const problems = await checkBudget(outDir)
  if (problems.length > 0) {
    throw new Error(`Not published; nothing was copied:\n${problems.map((p) => `  ${explain(p)}`).join('\n')}`)
  }

  const parent = dirname(publishDir)
  await mkdir(parent, { recursive: true })
  const staging = await mkdtemp(join(parent, `.${basename(publishDir)}-`))
  try {
    for (const file of ALL_FILES) await copyFile(join(outDir, file), join(staging, file))
    await mkdir(publishDir, { recursive: true })
    for (const file of ALL_FILES) await rename(join(staging, file), join(publishDir, file))
    const managed = new Set(ALL_FILES)
    for (const file of await readdir(publishDir)) {
      if (!managed.has(file) && isImage(file)) await rm(join(publishDir, file))
    }
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}
