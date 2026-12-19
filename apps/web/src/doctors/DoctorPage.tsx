import type { ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { type DoctorDetail, useDoctor } from '../api'
import { FINDING_LABELS, formatElapsed } from '../format'
import { CaseTable } from '../pages/CaseListPage'
import { listReturnState } from '../pages/list-return'
import { Icon } from '../ui/Glyph'
import { LoadError } from '../ui/LoadError'
import { EstimateBlock } from './EstimateBlock'
import { formatPct, formatRatePct, materialLabel, periodSearch, provenance, readPeriod } from './labels'
import { PeriodTabs } from './PeriodTabs'
import { RateCell } from './RateCell'

const NO_RETURN = listReturnState('')

/** One dentist's figures for the period: rates with their counts, two labelled estimates and a suggested next step. */
export function DoctorPage() {
  const { id = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const period = readPeriod(params)
  const { data, error, isPending, isFetching, refetch } = useDoctor(id, period)

  return (
    <main className="page doctor-page">
      <Link to={`/lab/doctors${periodSearch(period)}`} className="crumbs">
        <Icon name="back" />
        All dentists
      </Link>
      {isPending && (
        <p className="state" role="status">
          Loading the dentist…
        </p>
      )}
      {error && (
        <LoadError message={error.message} onRetry={() => void refetch()} retrying={isFetching} />
      )}
      {data && (
        <>
          <div className="page-head">
            <div>
              <h1>{data.displayName}</h1>
              <p>{provenance(data.cases, data.liveCases)}</p>
            </div>
          </div>
          <PeriodTabs
            period={period}
            onPeriod={(p) => setParams(new URLSearchParams(periodSearch(p)))}
          />
          {data.tooFew ? <CountsOnly d={data} /> : <Figures d={data} />}
          <Section title="Recent cases" meta="Newest scans first">
            <CaseTable
              cases={data.recentCases}
              label={`${data.displayName}: recent cases`}
              tableRef={null}
              linkState={NO_RETURN}
              empty="No cases in this period."
              shipped={false}
              neutral
            />
          </Section>
        </>
      )}
    </main>
  )
}

function Section({
  title,
  meta,
  children,
}: {
  title: string
  meta?: string
  children: ReactNode
}) {
  return (
    <section className="doctor-sec">
      <div className="sec-h">
        <h2>{title}</h2>
        {meta && <span className="meta">{meta}</span>}
      </div>
      {children}
    </section>
  )
}

/** Below the minimum: counts only, no rates, no estimates and no next step. */
function CountsOnly({ d }: { d: DoctorDetail }) {
  const counts: [string, string][] = [
    ['Cases', String(d.cases)],
    ['First runs without a clearance finding', ofN(d.firstTimePass)],
    ['Clearance-flagged first runs', ofN(d.clearanceFlag)],
    ['Rescans of clearance-flagged cases', ofN(d.rescan)],
    ['Clearance-related remakes of shipped cases', ofN(d.remake.clearance)],
    ['Other remakes of shipped cases', ofN(d.remake.other)],
    ['Open remakes', String(d.openRemakes)],
    ['Answered decision requests', String(d.responses)],
  ]
  return (
    <>
      <p className="doctor-few" role="note">
        Too few cases to compare ({d.cases} {d.cases === 1 ? 'case' : 'cases'}; {d.minCases}{' '}
        needed)
      </p>
      <Section title="Counts">
        <table className="register counts">
          <tbody>
            {counts.map(([name, value]) => (
              <tr key={name}>
                <th scope="row">{name}</th>
                <td className="num">{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    </>
  )
}

const ofN = (r: { k: number; n: number }) => `${r.k} of ${r.n}`

function Figures({ d }: { d: DoctorDetail }) {
  const firstRuns = d.firstTimePass.n
  return (
    <>
      <div className="doctor-grid">
        <Section title="First-time pass">
          <p className="figure">
            <RateCell rate={d.firstTimePass} tooFew={false} />
          </p>
          <p className="caption">
            First QC runs without a clearance finding.{' '}
            {d.labRates.firstTimePass !== null &&
              `Lab-wide ${formatRatePct(d.labRates.firstTimePass)} in the same period, for context.`}
          </p>
        </Section>
        <Section title="Response time">
          <p className="figure num">
            {d.responseMedianMin === null ? (
              <>
                — <span className="rate-n">n = 0</span>
              </>
            ) : (
              <>
                {formatElapsed(d.responseMedianMin * 60_000)}{' '}
                <span className="rate-n">median · n = {d.responses}</span>
              </>
            )}
          </p>
          <p className="caption">
            From sending a decision request to the answer, taken from the latest request sent on
            each case. A reply by anyone at the practice counts.
          </p>
        </Section>
        <Section title="Rescans">
          <p className="figure">
            <RateCell rate={d.rescan} tooFew={false} />
          </p>
          <p className="caption">Of clearance-flagged cases.</p>
        </Section>
        <Section title="Remakes">
          <dl className="doctor-pairs">
            <div>
              <dt>Clearance-related</dt>
              <dd>
                <RateCell rate={d.remake.clearance} tooFew={false} />
              </dd>
            </div>
            <div>
              <dt>Other (fracture included)</dt>
              <dd>
                <RateCell rate={d.remake.other} tooFew={false} />
              </dd>
            </div>
            <div>
              <dt>Open, waiting for a decision</dt>
              <dd className="num">{d.openRemakes}</dd>
            </div>
          </dl>
          <p className="caption">Of shipped cases.</p>
        </Section>
      </div>

      <Section title="Flag mix" meta={`${firstRuns} completed first runs`}>
        <div className="doctor-grid doctor-grid--two">
          <table className="register counts" aria-label="Flags by finding type">
            <thead>
              <tr>
                <th>Finding type</th>
                <th className="num-col">First runs</th>
              </tr>
            </thead>
            <tbody>
              {d.flagMix.byType.length === 0 && (
                <tr>
                  <td colSpan={2} className="muted">
                    No findings
                  </td>
                </tr>
              )}
              {d.flagMix.byType.map((t) => (
                <tr key={t.type}>
                  <th scope="row">{FINDING_LABELS[t.type]}</th>
                  <td className="num-col num">
                    {t.count} of {firstRuns}
                    {firstRuns > 0 && ` · ${formatPct(t.count / firstRuns)}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="register counts" aria-label="Clearance flags by material">
            <thead>
              <tr>
                <th>Material</th>
                <th className="num-col">Clearance-flagged</th>
              </tr>
            </thead>
            <tbody>
              {d.flagMix.byMaterial.map((m) => (
                <tr key={m.material ?? 'none'}>
                  <th scope="row">{materialLabel(m.material)}</th>
                  <td className="num-col num">
                    {m.flagged} of {m.cases}
                    {m.cases > 0 && ` · ${formatPct(m.flagged / m.cases)}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="Estimates" meta="Synthetic history; not a charge">
        <div className="doctor-grid doctor-grid--two">
          <EstimateBlock title="Remakes prevented by rescans" estimate={d.prevented} />
          <EstimateBlock
            title="Guarantee cost"
            estimate={d.guaranteeCost}
            included={d.guaranteeCost.included}
            excluded={d.guaranteeCost.excluded}
          />
        </div>
      </Section>

      <Section title="Suggested next step">
        <NextStep step={d.nextStep} />
      </Section>
    </>
  )
}

function NextStep({ step }: { step: DoctorDetail['nextStep'] }) {
  return (
    <div className="next-step" data-testid="next-step">
      Suggestion — the lab decides.{' '}
      {step.kind === 'prep_reference' && step.url ? (
        <a href={step.url} target="_blank" rel="noreferrer">
          Share a reference on crown prep reduction
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      ) : step.kind === 'callback_window' ? (
        <strong>Agree a callback window</strong>
      ) : (
        <strong>No action suggested</strong>
      )}
      {step.kind === 'prep_reference' && step.title && (
        <span className="caption next-step-title">{step.title}</span>
      )}
    </div>
  )
}
