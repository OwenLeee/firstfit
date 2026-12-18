import type { CaseDetail, QcFinding } from '../api'
import { formatFinding, formatShortDateTime } from '../format'
import { Glyph } from '../ui/Glyph'

type Rx = NonNullable<CaseDetail['rx']>
type Issue = Rx['merge']['issues'][number]

const ISSUE_TYPE: Partial<Record<QcFinding['type'], Issue['type']>> = {
  RX_MISSING: 'rx_missing',
  RX_CONFLICT: 'rx_conflict',
  RX_LOW_CONFIDENCE: 'rx_low_confidence',
}

/** The key a confirm event's `fields` uses for each Rx field. */
const CONFIRM_KEY: Record<Issue['field'], string> = {
  material: 'material',
  fdi: 'toothFdi',
  shade: 'shade',
}

/** The Rx issue a finding was raised for, once a technician settled it. */
/** "Medium severity": the level in words, never the bare enum. */
function severityLabel(severity: QcFinding['severity']): string {
  return `${severity.charAt(0)}${severity.slice(1).toLowerCase()} severity`
}

function settledIssue(f: QcFinding, rx: Rx | null): Issue | undefined {
  const type = ISSUE_TYPE[f.type]
  if (!type || !rx || !f.detail) return undefined
  return rx.merge.issues.find(
    (i) => i.settled && i.type === type && i.field === f.detail?.field,
  )
}

/** When the field was confirmed: the latest event whose confirm gave it. */
function confirmedAt(
  field: Issue['field'],
  events: CaseDetail['events'],
): string | undefined {
  const key = CONFIRM_KEY[field]
  return [...events].reverse().find((e) => {
    const fields = e.payload.fields as Record<string, unknown> | undefined
    return fields !== undefined && fields !== null && key in fields
  })?.createdAt
}

/**
 * The latest QC run's findings, each with its severity. An Rx finding the
 * lab has since settled shows as resolved, with what was confirmed and when.
 */
export function FindingsList({
  findings,
  rx = null,
  events = [],
}: {
  findings: QcFinding[]
  rx?: Rx | null
  events?: CaseDetail['events']
}) {
  if (findings.length === 0) return <p className="muted">No findings.</p>
  return (
    <ul className="findings">
      {findings.map((f) => {
        const settled = settledIssue(f, rx)
        if (settled) {
          const at = confirmedAt(settled.field, events)
          return (
            <li key={f.id} className="f-resolved">
              <Glyph name="check" />
              <span>
                {formatFinding(f)} ·{' '}
                <span className={`severity severity-${f.severity}`}>
                  {severityLabel(f.severity)}
                </span>
                <span className="resolved-by">
                  Resolved · {settled.text}
                  {at && (
                    <>
                      {' · '}
                      <time dateTime={at}>{formatShortDateTime(at)}</time>
                    </>
                  )}
                </span>
              </span>
            </li>
          )
        }
        const below = f.measuredMm !== null && f.thresholdMm !== null && f.measuredMm < f.thresholdMm
        return (
          <li key={f.id} className={below ? 'f-open' : 'f-rx'}>
            <Glyph name={below ? 'triangle' : f.type === 'CLEARANCE' ? 'circle' : 'diamond'} />
            <span>
              {formatFinding(f)} ·{' '}
              <span className={`severity severity-${f.severity}`}>
                {severityLabel(f.severity)}
              </span>
            </span>
          </li>
        )
      })}
    </ul>
  )
}
