import { execFile } from 'node:child_process'
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { OVERVIEW } from './manifest.ts'
import { FRAMES_DIR, OUT_DIR } from './paths.ts'

export interface GifOptions {
  fps: number
  colors: number
  width: number
}

/** Starting settings, then the size levers in the order they are tried when the GIF is over budget. */
export const SIZE_STEPS: readonly GifOptions[] = [
  { fps: 12, colors: 128, width: 1000 },
  { fps: 12, colors: 96, width: 1000 },
  { fps: 10, colors: 96, width: 1000 },
  { fps: 10, colors: 96, width: 900 },
]

/** The frames are made for 12 a second; a lower output rate drops frames and keeps the length. */
export function ffmpegArgs(framesDir: string, outFile: string, opts: GifOptions): string[] {
  const filter =
    `fps=${opts.fps},scale=${opts.width}:-1:flags=lanczos,split[a][b];` +
    `[a]palettegen=max_colors=${opts.colors}:stats_mode=diff[p];` +
    `[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`
  return [
    '-y', '-loglevel', 'error',
    '-framerate', String(OVERVIEW.fps),
    '-i', join(framesDir, 'f%04d.png'),
    '-filter_complex', filter,
    '-loop', '0',
    outFile,
  ]
}

/** FRAMES_DIR → OUT_DIR/overview.gif, within its byte limit. */
export async function buildGif(): Promise<void> {
  const frames = (await readdir(FRAMES_DIR)).filter((f) => /^f\d{4}\.png$/.test(f))
  if (frames.length === 0) {
    throw new Error(`No frames in ${FRAMES_DIR}. Run \`make readme-images\` (or \`pnpm --filter readme-images capture\`) first.`)
  }
  const out = join(OUT_DIR, OVERVIEW.file)
  for (const opts of SIZE_STEPS) {
    await promisify(execFile)('ffmpeg', ffmpegArgs(FRAMES_DIR, out, opts))
    const bytes = (await stat(out)).size
    console.log(`${OVERVIEW.file}: ${frames.length} frames, ${opts.width} px, ${opts.fps} fps, ${opts.colors} colours, ${bytes} bytes`)
    if (bytes <= OVERVIEW.maxBytes) return
  }
  throw new Error(
    `${OVERVIEW.file} is over ${OVERVIEW.maxBytes} bytes even at 10 fps, 96 colours and 900 px. Shorten the first part (turn) to 24 frames and run again.`,
  )
}
