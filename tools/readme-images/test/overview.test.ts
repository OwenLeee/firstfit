import { describe, expect, it } from 'vitest'
import { ffmpegArgs, SIZE_STEPS } from '../src/gif.ts'
import { frameFile, PARTS } from '../src/overview.ts'
import { SCAN_CREDIT } from '../templates/credit.ts'
import { stageHtml } from '../templates/stage.ts'

describe('overview', () => {
  it('adds up to 12 seconds at 12 frames a second', () => {
    expect(PARTS.map((p) => p.name)).toEqual(['turn', 'tap', 'hold', 'pass'])
    expect(PARTS.reduce((n, p) => n + p.frames, 0)).toBe(144)
  })

  it('names frames so ffmpeg reads them in order', () => {
    expect(frameFile(0)).toBe('f0000.png')
    expect(frameFile(143)).toBe('f0143.png')
  })

  it('puts both pages on the stage and nothing typed', () => {
    const html = stageHtml('http://localhost:5173/lab/cases/abc', 'http://localhost:5173/d/tok')
    expect(html).toContain('id="lab"')
    expect(html).toContain('id="phone"')
    expect(html).toContain('src="http://localhost:5173/lab/cases/abc"')
    expect(html).not.toMatch(/\d\.\d\d\s*mm/)
  })

  it('credits the scan along the bottom of the stage', () => {
    expect(stageHtml('http://a/lab', 'http://a/d')).toContain(SCAN_CREDIT)
  })

  it('builds a looping palette GIF command', () => {
    const a = ffmpegArgs('/f', '/o.gif', { fps: 12, colors: 128, width: 1000 }).join(' ')
    for (const s of ['-framerate 12', 'f%04d.png', 'palettegen=max_colors=128', 'paletteuse', '-loop 0', '/o.gif']) {
      expect(a).toContain(s)
    }
  })

  it('keeps the input at 12 frames a second when the output drops to 10', () => {
    const a = ffmpegArgs('/f', '/o.gif', { fps: 10, colors: 96, width: 900 }).join(' ')
    expect(a).toContain('-framerate 12')
    expect(a).toContain('fps=10')
    expect(a).toContain('scale=900:-1')
  })

  it('tries the size levers in the order given', () => {
    expect(SIZE_STEPS).toEqual([
      { fps: 12, colors: 128, width: 1000 },
      { fps: 12, colors: 96, width: 1000 },
      { fps: 10, colors: 96, width: 1000 },
      { fps: 10, colors: 96, width: 900 },
    ])
  })
})
