import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { FACTS_FILE } from './manifest.ts'

/** Figures read from the app during capture; every number an image shows comes from here. */
export interface Facts {
  /** Thinnest wall of the flagged case, as the app shows it, e.g. "0.60". */
  flaggedMinMm: string
  /** Minimum wall for the material, e.g. "1.00". */
  thresholdMm: string
  /** e.g. "Zirconia". */
  material: string
  /** Thinnest wall after the rescan, e.g. "1.20". */
  rescanMinMm: string
  /** e.g. "Charge per policy (50%)". */
  remakeSuggestion: string
  /** e.g. "Waived as goodwill". */
  remakeDecision: string
  /** Number of generated history cases, e.g. 2001. */
  syntheticCaseCount: number
  scanSource: 'bits2bites'
}

/** Millimetres as the app shows them: two decimals. */
const MM_FIELDS = ['flaggedMinMm', 'thresholdMm', 'rescanMinMm'] as const satisfies readonly (keyof Facts)[]
const MM = /^\d+\.\d{2}$/
/** The step 6 header rounds the count to the nearest 100, so a smaller count would read "about 0". */
const MIN_SYNTHETIC_CASES = 100

const STRING_FIELDS = [
  'flaggedMinMm',
  'thresholdMm',
  'material',
  'rescanMinMm',
  'remakeSuggestion',
  'remakeDecision',
] as const satisfies readonly (keyof Facts)[]

export async function writeFacts(dir: string, facts: Facts): Promise<void> {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, FACTS_FILE), `${JSON.stringify(facts, null, 2)}\n`)
}

/** Reads facts.json from dir; throws naming every missing or empty field. */
export async function readFacts(dir: string): Promise<Facts> {
  const path = join(dir, FACTS_FILE)
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    throw new Error(`There is no ${path}. Run \`pnpm --filter readme-images capture\` (or \`make readme-images\`) first.`)
  }
  const data: unknown = JSON.parse(text)
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error(`${path} does not hold an object`)
  }
  const record = data as Record<string, unknown>
  const bad: string[] = []
  for (const field of STRING_FIELDS) {
    const value = record[field]
    if (typeof value !== 'string' || value.trim() === '') bad.push(field)
  }
  for (const field of MM_FIELDS) {
    const value = record[field]
    if (typeof value === 'string' && value.trim() !== '' && !MM.test(value)) bad.push(`${field} (not two decimals)`)
  }
  const count = record.syntheticCaseCount
  if (typeof count !== 'number' || !Number.isInteger(count) || count < MIN_SYNTHETIC_CASES) {
    bad.push(`syntheticCaseCount (at least ${MIN_SYNTHETIC_CASES})`)
  }
  if (record.scanSource !== 'bits2bites') bad.push('scanSource')
  if (bad.length > 0) {
    throw new Error(
      `${path} has missing or empty fields: ${bad.join(', ')}. Run \`pnpm --filter readme-images capture\` again on a freshly seeded database.`,
    )
  }
  return {
    flaggedMinMm: record.flaggedMinMm as string,
    thresholdMm: record.thresholdMm as string,
    material: record.material as string,
    rescanMinMm: record.rescanMinMm as string,
    remakeSuggestion: record.remakeSuggestion as string,
    remakeDecision: record.remakeDecision as string,
    syntheticCaseCount: count as number,
    scanSource: 'bits2bites',
  }
}
