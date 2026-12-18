import type { CaseDetail } from '../api'
import { formatEvent } from '../format'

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
    <section>
      <h2>
        Event log{' '}
        {chain.valid ? (
          <span className="badge ok">Chain verified ✓</span>
        ) : (
          <span className="badge bad">
            Chain verified ✗ (broken at #{chain.brokenAtSeq})
          </span>
        )}
      </h2>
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
              <td>{e.seq}</td>
              <td>{formatEvent(e)}</td>
              <td>{e.actor}</td>
              <td className="muted">
                {new Date(e.createdAt).toLocaleString()}
              </td>
              <td>
                <code title={e.prevHash}>
                  {e.prevHash.slice(0, HASH_CHARS)}
                </code>
              </td>
              <td>
                <code title={e.hash}>{e.hash.slice(0, HASH_CHARS)}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
