import type { QcFinding } from '../api'
import { formatFinding } from '../format'

/** The latest QC run's findings, each with its severity. */
export function FindingsList({ findings }: { findings: QcFinding[] }) {
  return (
    <section>
      <h2>Findings</h2>
      {findings.length === 0 ? (
        <p className="muted">No findings.</p>
      ) : (
        <ul>
          {findings.map((f) => (
            <li key={f.id}>
              {formatFinding(f)} ·{' '}
              <span className={`severity severity-${f.severity}`}>
                {f.severity.toLowerCase()}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
