import * as fs from 'node:fs/promises'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFacts, writeFacts, type Facts } from '../src/facts.ts'
import { ALL_FILES } from '../src/manifest.ts'
import { checkBudget, publish } from '../src/publish.ts'

// rename and mkdtemp pass through to the real ones unless a test makes a call fail.
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  return { ...real, rename: vi.fn(real.rename), mkdtemp: vi.fn(real.mkdtemp) }
})

const realFs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')

/** Makes the calls of `fn` with these 1-based numbers throw, counting from now. */
function failCalls(fn: unknown, numbers: number[], message: string): void {
  const mock = vi.mocked(fn as (...args: unknown[]) => Promise<unknown>)
  const real = (fn === fs.rename ? realFs.rename : realFs.mkdtemp) as (...args: unknown[]) => Promise<unknown>
  let n = 0
  mock.mockImplementation(async (...args: unknown[]) => {
    n += 1
    if (numbers.includes(n)) throw new Error(message)
    return real(...args)
  })
}

const FACTS: Facts = {
  flaggedMinMm: '0.60',
  thresholdMm: '1.00',
  material: 'Zirconia',
  rescanMinMm: '1.20',
  remakeSuggestion: 'Charge per policy (50%)',
  remakeDecision: 'Waived as goodwill',
  syntheticCaseCount: 2001,
  scanSource: 'bits2bites',
}

let root: string
let outDir: string
let publishDir: string

async function fillOut(content = 'new'): Promise<void> {
  for (const file of ALL_FILES) {
    if (file === 'facts.json') await writeFacts(outDir, FACTS)
    else await writeFile(join(outDir, file), content)
  }
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'readme-images-'))
  outDir = join(root, 'out')
  publishDir = join(root, 'docs', 'readme')
  await mkdir(outDir, { recursive: true })
  await mkdir(publishDir, { recursive: true })
  await writeFile(join(publishDir, 'banner.png'), 'old')
})

afterEach(async () => {
  vi.mocked(fs.rename).mockImplementation(realFs.rename)
  vi.mocked(fs.mkdtemp).mockImplementation(realFs.mkdtemp)
  await rm(root, { recursive: true, force: true })
})

describe('publish', () => {
  it('reports a missing file and copies nothing', async () => {
    await fillOut()
    await rm(join(outDir, 'step-4-pass.png'))
    const err = await publish(outDir, publishDir).then(() => null, (e: unknown) => e as Error)
    expect(err).toBeInstanceOf(Error)
    expect(err!.message).toContain('step-4-pass.png')
    expect(err!.message).toContain('missing')
    expect(await readFile(join(publishDir, 'banner.png'), 'utf8')).toBe('old')
    expect(await readdir(publishDir)).toEqual(['banner.png'])
  })

  it('reports a file over its limit and copies nothing', async () => {
    await fillOut()
    await writeFile(join(outDir, 'inside-engine.png'), Buffer.alloc(150_001))
    await expect(publish(outDir, publishDir)).rejects.toThrow(/inside-engine\.png.*too-large/)
    expect(await readFile(join(publishDir, 'banner.png'), 'utf8')).toBe('old')
    expect(await readdir(publishDir)).toEqual(['banner.png'])
  })

  it('reports the folder over its limit', async () => {
    await fillOut(Buffer.alloc(100).toString())
    const problems = await checkBudget(outDir, { folderMaxBytes: 1_000 })
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatchObject({ file: 'docs/readme', reason: 'too-large', maxBytes: 1_000 })
  })

  it('finds no problem in a complete set within its limits', async () => {
    await fillOut()
    expect(await checkBudget(outDir)).toEqual([])
  })

  it('replaces managed files and removes stale images', async () => {
    await writeFile(join(publishDir, 'old-step.png'), 'old')
    await writeFile(join(publishDir, 'old-loop.gif'), 'old')
    await writeFile(join(publishDir, 'notes.txt'), 'keep')
    await fillOut()
    await publish(outDir, publishDir)
    expect(await readFile(join(publishDir, 'banner.png'), 'utf8')).toBe('new')
    const left = await readdir(publishDir)
    expect(left).not.toContain('old-step.png')
    expect(left).not.toContain('old-loop.gif')
    expect(await readFile(join(publishDir, 'notes.txt'), 'utf8')).toBe('keep')
    expect([...left].sort()).toEqual([...ALL_FILES, 'notes.txt'].sort())
    expect(await readdir(join(publishDir, '..'))).toEqual(['readme'])
  })

  it('restores every managed file when a rename fails half way', async () => {
    for (const file of ALL_FILES) await writeFile(join(publishDir, file), 'old')
    // A non-empty folder where step-4-pass.png goes makes its rename fail after earlier ones succeeded.
    await rm(join(publishDir, 'step-4-pass.png'))
    await mkdir(join(publishDir, 'step-4-pass.png', 'inside'), { recursive: true })
    await fillOut()
    await expect(publish(outDir, publishDir)).rejects.toThrow(/docs\/readme was restored and nothing was published/)
    for (const file of ALL_FILES) {
      if (file === 'step-4-pass.png') continue
      expect(await readFile(join(publishDir, file), 'utf8'), file).toBe('old')
    }
    expect(await readdir(join(publishDir, '..'))).toEqual(['readme'])
  })

  it('keeps the old files in the backup folder when putting them back fails too', async () => {
    for (const file of ALL_FILES) await writeFile(join(publishDir, file), 'old')
    await fillOut()
    // 15 moves out, 5 moves in succeed; the 6th move in fails, and so does the first move back.
    failCalls(fs.rename, [21, 22], 'simulated failure')
    const err = await publish(outDir, publishDir).then(() => null, (e: unknown) => e as Error)
    expect(err!.message).toMatch(/docs\/readme is incomplete/)
    expect(err!.message).toContain('git checkout -- docs/readme')
    const backups = (await readdir(join(publishDir, '..'))).filter((d) => d.startsWith('.readme-old-'))
    expect(backups).toHaveLength(1)
    expect(err!.message).toContain(backups[0])
    // Every old file is either back in place or still in the backup folder; none is lost.
    for (const file of ALL_FILES) {
      const inPlace = await readFile(join(publishDir, file), 'utf8').catch(() => undefined)
      const inBackup = await readFile(join(publishDir, '..', backups[0]!, file), 'utf8').catch(() => undefined)
      expect(inPlace === 'old' || inBackup === 'old', file).toBe(true)
    }
    expect((await readdir(join(publishDir, '..'))).filter((d) => d.startsWith('.readme-new-'))).toEqual([])
  })

  it('leaves a folder named like an image alone after a successful swap', async () => {
    await mkdir(join(publishDir, 'notes.png'))
    await fillOut()
    await publish(outDir, publishDir)
    expect(await readdir(publishDir)).toContain('notes.png')
    expect(await readFile(join(publishDir, 'banner.png'), 'utf8')).toBe('new')
  })

  it('leaves no temporary folder behind when the second one cannot be made', async () => {
    await fillOut()
    failCalls(fs.mkdtemp, [2], 'simulated mkdtemp failure')
    await expect(publish(outDir, publishDir)).rejects.toThrow(/simulated mkdtemp failure/)
    expect(await readdir(join(publishDir, '..'))).toEqual(['readme'])
    expect(await readFile(join(publishDir, 'banner.png'), 'utf8')).toBe('old')
  })

  it('creates the publish folder when it does not exist yet', async () => {
    await rm(publishDir, { recursive: true })
    await fillOut()
    await publish(outDir, publishDir)
    expect([...(await readdir(publishDir))].sort()).toEqual([...ALL_FILES].sort())
  })
})

describe('facts', () => {
  it('reads back what was written', async () => {
    await writeFacts(outDir, FACTS)
    expect(await readFacts(outDir)).toEqual(FACTS)
  })

  it('readFacts says what to run when facts.json is missing or wrong', async () => {
    await expect(readFacts(outDir)).rejects.toThrow(/^There is no .*facts\.json\. Run `pnpm --filter readme-images capture`/)
    await writeFile(join(outDir, 'facts.json'), JSON.stringify({ ...FACTS, material: '' }))
    await expect(readFacts(outDir)).rejects.toThrow(/Run `pnpm --filter readme-images capture` again/)
  })

  it('readFacts names the missing field', async () => {
    const { rescanMinMm: _omit, ...rest } = FACTS
    await writeFile(join(outDir, 'facts.json'), JSON.stringify(rest))
    await expect(readFacts(outDir)).rejects.toThrow(/rescanMinMm/)
  })

  it('readFacts wants millimetres with two decimals', async () => {
    await writeFile(join(outDir, 'facts.json'), JSON.stringify({ ...FACTS, flaggedMinMm: '0.6', rescanMinMm: 'abc' }))
    const err = await readFacts(outDir).then(() => null, (e: unknown) => e as Error)
    expect(err?.message).toMatch(/flaggedMinMm/)
    expect(err?.message).toMatch(/rescanMinMm/)
    expect(err?.message).not.toMatch(/thresholdMm/)
  })

  it('readFacts wants at least 100 generated cases', async () => {
    await writeFile(join(outDir, 'facts.json'), JSON.stringify({ ...FACTS, syntheticCaseCount: 40 }))
    await expect(readFacts(outDir)).rejects.toThrow(/syntheticCaseCount/)
    await writeFile(join(outDir, 'facts.json'), JSON.stringify({ ...FACTS, syntheticCaseCount: 100 }))
    await expect(readFacts(outDir)).resolves.toMatchObject({ syntheticCaseCount: 100 })
  })

  it('readFacts names an empty field', async () => {
    await writeFile(join(outDir, 'facts.json'), JSON.stringify({ ...FACTS, material: '  ' }))
    await expect(readFacts(outDir)).rejects.toThrow(/material/)
  })
})
