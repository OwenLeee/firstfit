import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFacts, writeFacts, type Facts } from '../src/facts.ts'
import { ALL_FILES } from '../src/manifest.ts'
import { checkBudget, publish } from '../src/publish.ts'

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
