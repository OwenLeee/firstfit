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

/** A failed swap whose old files could not all be put back; they stay in the backup folder. */
class IncompleteRestore extends Error {}

/**
 * Publishes outDir to publishDir only if the whole set passes checkBudget.
 * The new files are first copied into a temporary folder beside publishDir, so a
 * failure while copying leaves publishDir untouched. The managed files already in
 * publishDir are then moved to a backup folder and the new ones renamed into place;
 * if any of that fails, what was renamed in is removed and the backups are moved
 * back, so publishDir is left as it was. If moving a backup back fails as well, the
 * backup folder is kept and the error names it. Last, any other PNG or GIF file left
 * in publishDir is removed, and its name printed.
 */
export async function publish(outDir: string, publishDir: string): Promise<void> {
  const problems = await checkBudget(outDir)
  if (problems.length > 0) {
    throw new Error(
      `Not published; nothing was copied:\n${problems.map((p) => `  ${explain(p)}`).join('\n')}\nRun \`make readme-images\` on a freshly seeded database to make a complete set.`,
    )
  }

  const parent = dirname(publishDir)
  const name = basename(publishDir)
  await mkdir(parent, { recursive: true })
  let staging: string | undefined
  let backup: string | undefined
  let keepBackup = false
  try {
    staging = await mkdtemp(join(parent, `.${name}-new-`))
    backup = await mkdtemp(join(parent, `.${name}-old-`))
    for (const file of ALL_FILES) await copyFile(join(outDir, file), join(staging, file))
    await mkdir(publishDir, { recursive: true })
    await swapIn(staging, backup, publishDir)
    const managed = new Set(ALL_FILES)
    for (const file of await readdir(publishDir)) {
      if (!managed.has(file) && isImage(file) && (await isFile(join(publishDir, file)))) {
        await rm(join(publishDir, file))
        console.log(`removed ${join(name, file)}: an image this tool does not make`)
      }
    }
  } catch (err) {
    keepBackup = err instanceof IncompleteRestore
    throw err
  } finally {
    if (staging) await rm(staging, { recursive: true, force: true })
    if (backup && !keepBackup) await rm(backup, { recursive: true, force: true })
  }
}

async function isFile(path: string): Promise<boolean> {
  return (await sizeOf(path)) !== undefined
}

/** Replaces every managed file in publishDir with the one in staging, or none of them. */
async function swapIn(staging: string, backup: string, publishDir: string): Promise<void> {
  const movedOut: string[] = []
  const movedIn: string[] = []
  try {
    for (const file of ALL_FILES) {
      if (await isFile(join(publishDir, file))) {
        await rename(join(publishDir, file), join(backup, file))
        movedOut.push(file)
      }
    }
    for (const file of ALL_FILES) {
      await rename(join(staging, file), join(publishDir, file))
      movedIn.push(file)
    }
  } catch (err) {
    const shown = `${basename(dirname(publishDir))}/${basename(publishDir)}`
    for (const file of movedIn) await rm(join(publishDir, file), { force: true })
    const stuck: string[] = []
    for (const file of movedOut) {
      try {
        await rename(join(backup, file), join(publishDir, file))
      } catch {
        stuck.push(file)
      }
    }
    if (stuck.length > 0) {
      throw new IncompleteRestore(
        `Publishing failed (${(err as Error).message}), and ${stuck.length} old file(s) could not be put back: ${stuck.join(', ')}. ${shown} is incomplete. The old files are in ${backup}: move them back into ${shown}, or run \`git checkout -- ${shown}\`.`,
      )
    }
    throw new Error(`Publishing failed (${(err as Error).message}); ${shown} was restored and nothing was published.`)
  }
}
