import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { emptyDirs } from '../src/paths.ts'

let root: string | undefined
afterEach(async () => {
  if (root) await rm(root, { recursive: true, force: true })
})

describe('emptyDirs', () => {
  it('leaves each folder present and empty', async () => {
    root = await mkdtemp(join(tmpdir(), 'readme-images-empty-'))
    const full = join(root, 'out')
    await mkdir(join(full, 'nested'), { recursive: true })
    await writeFile(join(full, 'overview.gif'), 'from an earlier run')
    await writeFile(join(full, 'nested', 'f0000.png'), 'x')
    const missing = join(root, 'frames')
    await emptyDirs(full, missing)
    expect(await readdir(full)).toEqual([])
    expect(await readdir(missing)).toEqual([])
  })
})
