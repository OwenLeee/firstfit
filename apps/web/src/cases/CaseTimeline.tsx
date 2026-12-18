import { useEffect, useState } from 'react'
import type { CaseDetail } from '../api'
import { formatElapsed, formatEvent, isRxConfirmed } from '../format'

/** Re-renders every second while `active`, returning the current time. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

export function CaseTimeline({
  timeline,
  events,
}: {
  timeline: CaseDetail['timeline']
  events: CaseDetail['events']
}) {
  const scanAt = new Date(timeline.scanSubmittedAt).getTime()
  const waiting = timeline.notifiedAt === null
  const now = useNow(waiting)

  const steps: { label: string; at: string | null }[] = [
    { label: 'Scan submitted', at: timeline.scanSubmittedAt },
    { label: 'Ingested', at: timeline.ingestedAt },
    { label: 'QC done', at: timeline.qcDoneAt },
    { label: 'Dentist notified', at: timeline.notifiedAt },
    { label: 'Decided', at: timeline.decidedAt },
  ]
  // An Rx confirm on a passed case changes no status; it shows as its own step.
  const rxConfirms = events
    .filter(isRxConfirmed)
    .map((e) => ({ label: formatEvent(e), at: e.createdAt }))
  steps.splice(3, 0, ...rxConfirms)

  return (
    <section>
      <h2>
        Timeline
        {waiting && (
          <span className="muted timeline-live">
            {' '}
            · since scan {formatElapsed(now - scanAt)}
          </span>
        )}
      </h2>
      <ol className="timeline">
        {steps.map((s) => (
          <li key={s.label} className={s.at ? 'done' : 'pending'}>
            <strong>{s.label}</strong>
            <span className="muted">
              {s.at
                ? ` · ${formatElapsed(new Date(s.at).getTime() - scanAt)}`
                : ' · waiting'}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}
