import type { CaseSummary } from '../api'
import { formatStatus } from '../format'
import { Glyph, type GlyphName } from './Glyph'

type Status = CaseSummary['status']
type Tone = 'flag' | 'pass' | 'hold' | 'neutral' | 'progress'

/**
 * Every status has a word, a shape and an ink. Only a flagged scan, a pass and
 * a hold carry colour; the rest are neutral marks told apart by shape.
 */
const STAMPS: Record<Status, { glyph: GlyphName; tone: Tone }> = {
  RECEIVED: { glyph: 'dashed', tone: 'progress' },
  QC_RUNNING: { glyph: 'quarter', tone: 'progress' },
  RX_REVIEW: { glyph: 'diamond', tone: 'neutral' },
  QC_PASSED: { glyph: 'circle', tone: 'pass' },
  QC_FLAGGED: { glyph: 'triangle', tone: 'flag' },
  PENDING_REVIEW: { glyph: 'sheet', tone: 'neutral' },
  AWAITING_DECISION: { glyph: 'hourglass', tone: 'neutral' },
  ON_HOLD: { glyph: 'octagon', tone: 'hold' },
  FOLLOW_UP: { glyph: 'square', tone: 'neutral' },
  READY_FOR_DESIGN: { glyph: 'circleDot', tone: 'neutral' },
  SHIPPED: { glyph: 'check', tone: 'neutral' },
  REMAKE_REVIEW: { glyph: 'remakeReview', tone: 'neutral' },
  REMAKE_IN_PROGRESS: { glyph: 'remakeWork', tone: 'neutral' },
}

/** A case status as a stamp: word plus shape, never colour alone. */
export function StatusStamp({ status }: { status: Status }) {
  const stamp = STAMPS[status] as (typeof STAMPS)[Status] | undefined
  // A status added to the API after this bundle was built: no shape, raw text.
  if (!stamp) return <span className="stamp s-neutral">{status}</span>
  const { glyph, tone } = stamp
  return (
    <span className={`stamp s-${tone}`}>
      <Glyph name={glyph} />
      {formatStatus(status)}
    </span>
  )
}

export type VerdictKind = 'pass' | 'flag' | 'hold'

const VERDICTS: Record<VerdictKind, { glyph: GlyphName; word: string }> = {
  pass: { glyph: 'circle', word: 'Pass' },
  flag: { glyph: 'triangle', word: 'Flag' },
  hold: { glyph: 'octagon', word: 'Hold' },
}

/** An inspection verdict: PASS circle, FLAG triangle or HOLD octagon. */
export function Verdict({
  kind,
  large = false,
}: {
  kind: VerdictKind
  large?: boolean
}) {
  const { glyph, word } = VERDICTS[kind]
  return (
    <span className={`verdict v-${kind}${large ? ' verdict--lg' : ''}`}>
      <Glyph name={glyph} />
      {word}
    </span>
  )
}
