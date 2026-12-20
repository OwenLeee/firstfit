import { mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

/** The repository root: this file sits in tools/readme-images/src. */
export const REPO_ROOT: string = resolve(import.meta.dirname, '..', '..', '..')

const PACKAGE_DIR = join(REPO_ROOT, 'tools', 'readme-images')

/** Scratch space for one run; ignored by git. */
export const WORK_DIR: string = join(PACKAGE_DIR, '.work')
/** Screenshots taken from the running app. */
export const RAW_DIR: string = join(WORK_DIR, 'raw')
/** Frames for the overview GIF. */
export const FRAMES_DIR: string = join(WORK_DIR, 'frames')
/** Filled-in templates, kept for inspection. */
export const HTML_DIR: string = join(WORK_DIR, 'html')
/** Finished images and facts.json, before they are published. */
export const OUT_DIR: string = join(WORK_DIR, 'out')
/** Where the README reads its images from. */
export const PUBLISH_DIR: string = join(REPO_ROOT, 'docs', 'readme')

/** Removes everything in each folder and leaves it empty, so no file from an earlier run is left. */
export async function emptyDirs(...dirs: string[]): Promise<void> {
  for (const dir of dirs) {
    await rm(dir, { recursive: true, force: true })
    await mkdir(dir, { recursive: true })
  }
}
