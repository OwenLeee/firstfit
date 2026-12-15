import { Link } from 'react-router'
import { useCases } from '../api'
import { formatMm, formatStatus } from '../format'

export function CaseListPage() {
  const { data: cases, error, isPending } = useCases()

  return (
    <main className="page">
      <h1>Lab cases</h1>
      {isPending && <p className="muted">Loading cases…</p>}
      {error && <p className="error">{error.message}</p>}
      {cases && cases.length === 0 && <p className="muted">No cases yet.</p>}
      {cases && cases.length > 0 && (
        <table className="cases">
          <thead>
            <tr>
              <th>Status</th>
              <th>Tooth (FDI)</th>
              <th>Min clearance</th>
              <th>Threshold</th>
              <th>Updated</th>
            </tr>
          </thead>
          <tbody>
            {cases.map((c) => (
              <tr key={c.id}>
                <td>
                  <Link to={`/lab/cases/${c.id}`}>
                    <span className={`status status-${c.status}`}>
                      {formatStatus(c.status)}
                    </span>
                  </Link>
                  {c.qcError && <span className="error"> QC error</span>}
                </td>
                <td>{c.toothFdi}</td>
                <td
                  className={
                    c.minClearanceMm !== null && c.minClearanceMm < c.thresholdMm
                      ? 'below'
                      : undefined
                  }
                >
                  {formatMm(c.minClearanceMm)}
                </td>
                <td>{formatMm(c.thresholdMm)}</td>
                <td className="muted">
                  {new Date(c.updatedAt).toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  )
}
