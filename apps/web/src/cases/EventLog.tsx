import type { CaseDetail } from '../api'
import { formatDateTime, formatEvent } from '../format'
import { Glyph } from '../ui/Glyph'

const HASH_CHARS = 8

/** The case's hash-chained event log and whether the chain verifies. */
export function EventLog({
  events,
  chain,
}: {
  events: CaseDetail['events']
  chain: CaseDetail['chain']
}) {
  return (
    <section aria-labelledby="events-h">
      <div className="sec-h">
        <h2 id="events-h">Event log</h2>
        {chain.valid ? (
          <span className="chain ok">
            <Glyph name="check" />
            Chain verified
            <span className="muted">
              {` · ${events.length} ${events.length === 1 ? 'event' : 'events'}, each hashed with the one before`}
            </span>
          </span>
        ) : (
          <span className="chain bad">
            <Glyph name="triangle" />
            Chain broken at event #{chain.brokenAtSeq}
          </span>
        )}
      </div>
      <div className="table-scroll">
        <table className="events">
          <thead>
            <tr>
              <th>#</th>
              <th>Transition</th>
              <th>Actor</th>
              <th>Time</th>
              <th>Prev hash</th>
              <th>Hash</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.seq}>
                <td className="num seq">{e.seq}</td>
                <td className="what">{formatEvent(e)}</td>
                <td data-label="Actor">{e.actor}</td>
                <td className="t num" data-label="Time">
                  <time dateTime={e.createdAt}>{formatDateTime(e.createdAt)}</time>
                </td>
                <td data-label="Prev hash">
                  <code title={e.prevHash}>{e.prevHash.slice(0, HASH_CHARS)}</code>
                </td>
                <td data-label="Hash">
                  <code title={e.hash}>{e.hash.slice(0, HASH_CHARS)}</code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
