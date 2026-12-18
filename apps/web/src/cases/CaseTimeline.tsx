import { useEffect, useState } from 'react'
import type { CaseDetail } from '../api'
import { formatElapsed } from '../format'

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
}: {
  timeline: CaseDetail['timeline']
}) {
  const scanAt = new Date(timeline[0]?.at ?? Date.now()).getTime()
  const waiting = timeline.some((s) => s.at === null)
  const now = useNow(waiting)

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
        {timeline.map((s) => (
          <li key={s.key} className={s.at ? 'done' : 'pending'}>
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
