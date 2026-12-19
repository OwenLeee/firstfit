import { useState } from 'react'
import { Link } from 'react-router'
import {
  type CaseSummary,
  useAutoSent,
  useCases,
  usePolicies,
  useTogglePolicy,
} from '../api'
import { GuaranteeBadge } from '../decisions/GuaranteeBadge'
import {
  formatDateTime,
  formatMeasured,
  formatShortDateTime,
  formatStatus,
  formatThreshold,
  shortId,
} from '../format'
import { Glyph } from '../ui/Glyph'
import { LoadError } from '../ui/LoadError'
import { StatusStamp } from '../ui/StatusStamp'
import { ToleranceBar, ToleranceScale } from '../ui/ToleranceBar'

type Tab = 'all' | 'review' | 'auto'

const REVIEW_STATUSES: CaseSummary['status'][] = [
  'PENDING_REVIEW',
  'RX_REVIEW',
  'FOLLOW_UP',
]

export function CaseListPage() {
  const { data: cases, error, isPending, isFetching, refetch } = useCases()
  const [tab, setTab] = useState<Tab>('all')
  const needsReview = cases?.filter((c) => REVIEW_STATUSES.includes(c.status))

  const tabs: { key: Tab; label: string }[] = [
    { key: 'all', label: 'All' },
    {
      key: 'review',
      label: `Needs review${needsReview?.length ? ` (${needsReview.length})` : ''}`,
    },
    { key: 'auto', label: 'Auto-sent' },
  ]

  return (
    <main className="page">
      <div className="page-head">
        <h1>Lab cases</h1>
      </div>
      <div className="tabs" role="tablist" aria-label="Case filter">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            className="tab"
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab !== 'auto' && (
        <>
          {isPending && (
            <p className="state" role="status">
              Loading cases…
            </p>
          )}
          {error && (
            <LoadError
              message={error.message}
              onRetry={() => void refetch()}
              retrying={isFetching}
            />
          )}
          {cases && (
            <CaseTable
              cases={tab === 'all' ? cases : (needsReview ?? [])}
              empty={tab === 'all' ? 'No cases yet.' : 'Nothing needs review.'}
            />
          )}
        </>
      )}
      {tab === 'auto' && <AutoSentTab />}
    </main>
  )
}

function CaseTable({ cases, empty }: { cases: CaseSummary[]; empty: string }) {
  if (cases.length === 0) return <p className="state">{empty}</p>
  return (
    <div className="table-scroll">
      <table className="cases register case-register">
        <thead>
          <tr>
            <th>Case</th>
            <th>Status</th>
            <th className="col-opt">Doctor</th>
            <th className="col-opt" title="FDI tooth number">
              Tooth
            </th>
            <th className="col-opt">Guarantee</th>
            <th className="col-reading">
              <div className="reading reading-head">
                <span>Min clearance</span>
                <ToleranceScale ticks={[0, 1, 2]} />
              </div>
            </th>
            <th className="col-opt">Threshold</th>
            <th className="when col-opt">Created</th>
            <th className="when col-opt">Updated</th>
          </tr>
        </thead>
        <tbody>
          {cases.map((c) => (
            <tr key={c.id} className="case-row">
              <td className="case-id">
                {/* Stretched over the whole row by CSS, so the row is one link. */}
                <Link to={`/lab/cases/${c.id}`} className="row-link">
                  {shortId(c.id)}
                </Link>
              </td>
              <td>
                <StatusStamp status={c.status} />
                {c.qcError && (
                  <span className="qc-flagline error">
                    <Glyph name="triangle" />
                    QC error
                  </span>
                )}
              </td>
              <td className="nowrap col-opt">{c.doctorName}</td>
              <td className="tooth num col-opt">{c.toothFdi}</td>
              <td className="col-opt">
                <GuaranteeBadge
                  status={c.guaranteeStatus}
                  toothFdi={c.toothFdi}
                  compact
                />
              </td>
              <td className="nowrap col-reading">
                <Reading c={c} />
              </td>
              <td className={openRange(c) ? 'thr col-opt' : 'thr nowrap col-opt'}>
                {formatThreshold(c.thresholdMm, c.thresholdRangeMm)}
              </td>
              <td className="when nowrap col-opt">
                <ShortTime iso={c.createdAt} />
              </td>
              <td className="when nowrap col-opt">
                <ShortTime iso={c.updatedAt} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The range the material could still take, when it is still open. */
function openRange(c: CaseSummary) {
  const r = c.thresholdRangeMm
  return r && r.min !== r.max ? r : null
}

/** The measured minimum and where it sits against the required one. */
function Reading({ c }: { c: CaseSummary }) {
  const range = openRange(c)
  const required = range ? range.min : (c.thresholdRangeMm?.min ?? c.thresholdMm)
  const requiredText = formatThreshold(c.thresholdMm, c.thresholdRangeMm)
  const m = c.minClearanceMm
  return (
    <div className="reading">
      {m === null ? (
        <span className="val is-pending">
          {c.status === 'QC_RUNNING' ? 'Measuring…' : 'Not measured'}
        </span>
      ) : (
        <span className="val num">
          {formatMeasured(m, required)}
          <span className="unit"> mm</span>
        </span>
      )}
      <ToleranceBar
        measuredMm={m}
        requiredMm={required}
        requiredMaxMm={range ? range.max : null}
        label={
          m === null
            ? `Not measured yet; required ${requiredText}`
            : `${formatMeasured(m, required)} mm measured; required ${requiredText}`
        }
      />
    </div>
  )
}

/** A short timestamp for a cell; the full one shows on hover. */
function ShortTime({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={formatDateTime(iso)}>
      {formatShortDateTime(iso)}
    </time>
  )
}

function AutoSentTab() {
  const autoSent = useAutoSent()
  return (
    <>
      {autoSent.isPending && (
        <p className="state" role="status">
          Loading…
        </p>
      )}
      {autoSent.error && (
        <p className="state error" role="alert">
          {autoSent.error.message}
        </p>
      )}
      {autoSent.data && autoSent.data.length === 0 && (
        <p className="state">Nothing was sent automatically yet.</p>
      )}
      {autoSent.data && autoSent.data.length > 0 && (
        <div className="table-scroll">
        <table className="cases register">
          <thead>
            <tr>
              <th>Case</th>
              <th>Doctor</th>
              <th title="FDI tooth number">Tooth</th>
              <th>Policy</th>
              <th className="when">Sent</th>
              <th>Outcome</th>
            </tr>
          </thead>
          <tbody>
            {autoSent.data.map((a) => (
              <tr key={a.caseId}>
                <td className="case-id">
                  <Link to={`/lab/cases/${a.caseId}`}>{shortId(a.caseId)}</Link>
                </td>
                <td className="nowrap">{a.doctorName}</td>
                <td className="tooth num">{a.toothFdi}</td>
                <td className="num">{a.policyNumber === null ? '—' : `#${a.policyNumber}`}</td>
                <td className="when nowrap">
                  <ShortTime iso={a.sentAt} />
                </td>
                <td>
                  {a.choice ? formatStatus(a.choice) : formatStatus(a.status)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      <PoliciesList />
    </>
  )
}

/** Kill switch: a disabled policy sends its cases to technician review. */
function PoliciesList() {
  const policies = usePolicies()
  const toggle = useTogglePolicy()
  return (
    <section className="policies-block" aria-labelledby="policies-h">
      <div className="sec-h">
        <h2 id="policies-h">Auto-send policies</h2>
      </div>
      {policies.error && (
        <p className="state error" role="alert">
          {policies.error.message}
        </p>
      )}
      <ul className="policies">
        {policies.data?.map((p) => (
          <li key={p.id}>
            <label>
              <input
                type="checkbox"
                role="switch"
                checked={p.enabled}
                disabled={toggle.isPending}
                onChange={(e) =>
                  toggle.mutate({ id: p.id, enabled: e.target.checked })
                }
              />
              <span>
                <strong className="num">#{p.number}</strong> {p.name}
              </span>
            </label>
            <span className="muted">
              approved by {p.approvedBy} ·{' '}
              {p.enabled ? 'on' : 'off, cases go to review'}
            </span>
          </li>
        ))}
      </ul>
      {toggle.error && (
        <p className="state error" role="alert">
          {toggle.error.message}
        </p>
      )}
    </section>
  )
}
