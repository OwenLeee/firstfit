/** A screenshot taken from the running app, before any template is applied. */
export type RawShotId =
  | 'list-open'
  | 'case-flag'
  | 'heatmap'
  | 'rx-conflict'
  | 'review-draft'
  | 'dentist'
  | 'decision-answered'
  | 'case-pass'
  | 'event-log'
  | 'remake'
  | 'dentist-page-top'
  | 'dentist-page-estimates'

export type ImageId =
  | 'banner'
  | 'problem'
  | 'step-1-measured'
  | 'step-2-rx'
  | 'step-3-dentist'
  | 'step-4-pass'
  | 'step-5-remake'
  | 'step-6-dentist-page'
  | 'inside-engine'
  | 'inside-event-log'
  | 'inside-model'
  | 'inside-approval'
  | 'architecture'

export type TemplateName = 'banner' | 'problem' | 'step' | 'thumb' | 'architecture'

export interface ImageSpec {
  id: ImageId
  file: string
  template: TemplateName
  raw: RawShotId[]
  maxBytes: number
}

const FULL_MAX_BYTES = 500_000
const THUMB_MAX_BYTES = 150_000

function image(id: ImageId, template: TemplateName, raw: RawShotId[]): ImageSpec {
  return {
    id,
    file: `${id}.png`,
    template,
    raw,
    maxBytes: template === 'thumb' ? THUMB_MAX_BYTES : FULL_MAX_BYTES,
  }
}

export const IMAGES: readonly ImageSpec[] = [
  image('banner', 'banner', ['heatmap']),
  image('problem', 'problem', []),
  image('step-1-measured', 'step', ['case-flag']),
  image('step-2-rx', 'step', ['rx-conflict', 'review-draft']),
  image('step-3-dentist', 'step', ['list-open', 'decision-answered', 'dentist']),
  image('step-4-pass', 'step', ['case-pass']),
  image('step-5-remake', 'step', ['remake']),
  image('step-6-dentist-page', 'step', ['dentist-page-top', 'dentist-page-estimates']),
  image('inside-engine', 'thumb', ['heatmap']),
  image('inside-event-log', 'thumb', ['event-log']),
  image('inside-model', 'thumb', ['rx-conflict']),
  image('inside-approval', 'thumb', ['review-draft']),
  image('architecture', 'architecture', []),
]

export const OVERVIEW: { file: 'overview.gif'; maxBytes: 5_000_000; width: 1000; fps: 12 } = {
  file: 'overview.gif',
  maxBytes: 5_000_000,
  width: 1000,
  fps: 12,
}

export const FACTS_FILE = 'facts.json' as const

export const FOLDER_MAX_BYTES = 10_000_000 as const

/** Every file the tool publishes to docs/readme/. */
export const ALL_FILES: readonly string[] = [...IMAGES.map((i) => i.file), OVERVIEW.file, FACTS_FILE]
