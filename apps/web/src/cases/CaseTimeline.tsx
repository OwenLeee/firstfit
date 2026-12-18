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

/** Each step of the case with its time from the scan, right-aligned. */
export function CaseTimeline({
  timeline,
}: {
  timeline: CaseDetail['timeline']
}) {
  const scanAt = new Date(timeline[0]?.at ?? Date.now()).getTime()
  const waiting = timeline.some((s) => s.at === null)
  const now = useNow(waiting)
  return (
    <section aria-labelledby="timeline-h">
      <div className="sec-h">
        <h2 id="timeline-h">Timeline</h2>
        <span className="meta timeline-live">
          {waiting ? `since scan ${formatElapsed(now - scanAt)}` : 'Elapsed from scan'}
        </span>
      </div>
      <ol className="log">
        {timeline.map((s) => (
          <li key={s.key} className={s.at ? 'done' : 'pending'}>
            <strong>{s.label}</strong>
            <span className="t num">
              {s.at ? formatElapsed(new Date(s.at).getTime() - scanAt) : 'waiting'}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}
