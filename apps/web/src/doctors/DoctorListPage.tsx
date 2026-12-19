import { Link, useSearchParams } from 'react-router'
import { useDoctors } from '../api'
import { LoadError } from '../ui/LoadError'
import { periodSearch, readPeriod } from './labels'
import { PeriodTabs } from './PeriodTabs'
import { RateCell } from './RateCell'

/**
 * Every dentist in surname order (as the API sends them), with the period's case count, first-time pass
 * and open remakes. There is no sort control and no ranking: the list is for
 * finding a dentist, not for comparing them.
 */
export function DoctorListPage() {
  const [params, setParams] = useSearchParams()
  const period = readPeriod(params)
  const { data, error, isPending, isFetching, refetch } = useDoctors(period)
  const search = periodSearch(period)

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Dentists</h1>
          <p>
            All dentists are synthetic; their case history is generated, apart from cases
            sent in through the scanner portal.
          </p>
        </div>
      </div>
      <PeriodTabs
        period={period}
        onPeriod={(p) => setParams(new URLSearchParams(periodSearch(p)))}
      />
      {isPending && (
        <p className="state" role="status">
          Loading dentists…
        </p>
      )}
      {error && (
        <LoadError
          message={error.message}
          onRetry={() => void refetch()}
          retrying={isFetching}
        />
      )}
      {data && data.length === 0 && <p className="state">No dentists yet.</p>}
      {data && data.length > 0 && (
        <table className="register doctor-register" aria-label="Dentists, in surname order">
          <thead>
            <tr>
              <th>Dentist</th>
              <th className="num-col">Cases</th>
              <th>First-time pass</th>
              <th className="num-col">Open remakes</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.id} className="case-row">
                <td className="doctor-name">
                  {/* Stretched over the whole row by CSS, so the row is one link. */}
                  <Link to={`/lab/doctors/${d.id}${search}`} className="row-link">
                    {d.displayName}
                  </Link>
                </td>
                <td className="num-col num" data-label="Cases">
                  {d.cases}
                </td>
                <td data-label="First-time pass">
                  {d.tooFew ? (
                    <span className="muted">Too few cases to compare</span>
                  ) : (
                    <RateCell rate={d.firstTimePass} tooFew={false} />
                  )}
                </td>
                <td className="num-col num" data-label="Open remakes">
                  {d.openRemakes}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  )
}
