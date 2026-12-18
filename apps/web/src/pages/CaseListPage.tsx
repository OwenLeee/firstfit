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
  formatMm,
  formatShortDateTime,
  formatStatus,
  shortId,
} from '../format'

type Tab = 'all' | 'review' | 'auto'

const REVIEW_STATUSES: CaseSummary['status'][] = [
  'PENDING_REVIEW',
  'RX_REVIEW',
  'FOLLOW_UP',
]

export function CaseListPage() {
  const { data: cases, error, isPending } = useCases()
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
      <h1>Lab cases</h1>
      <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            className={tab === t.key ? 'tab active' : 'tab'}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab !== 'auto' && (
        <>
          {isPending && <p className="muted">Loading cases…</p>}
          {error && <p className="error">{error.message}</p>}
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
  if (cases.length === 0) return <p className="muted">{empty}</p>
  return (
    <div className="table-scroll">
      <table className="cases">
        <thead>
          <tr>
            <th>Case</th>
            <th>Status</th>
            <th>Doctor</th>
            <th title="FDI tooth number">Tooth</th>
            <th>Guarantee</th>
            <th>Min clearance</th>
            <th>Threshold</th>
            <th>Created</th>
            <th>Updated</th>
          </tr>
        </thead>
        <tbody>
          {cases.map((c) => (
            <tr key={c.id} className="case-row">
              <td>
                {/* Stretched over the whole row by CSS, so the row is one link. */}
                <Link to={`/lab/cases/${c.id}`} className="row-link">
                  {shortId(c.id)}
                </Link>
              </td>
              <td>
                <span className={`status status-${c.status}`}>
                  {formatStatus(c.status)}
                </span>
                {c.qcError && <span className="error"> QC error</span>}
              </td>
              <td className="nowrap">{c.doctorName}</td>
              <td>{c.toothFdi}</td>
              <td>
                <GuaranteeBadge
                  status={c.guaranteeStatus}
                  toothFdi={c.toothFdi}
                  compact
                />
              </td>
              <td
                className={
                  c.minClearanceMm !== null && c.minClearanceMm < c.thresholdMm
                    ? 'nowrap below'
                    : 'nowrap'
                }
              >
                {formatMm(c.minClearanceMm)}
              </td>
              <td className="nowrap">{formatMm(c.thresholdMm)}</td>
              <td className="muted nowrap">
                <ShortTime iso={c.createdAt} />
              </td>
              <td className="muted nowrap">
                <ShortTime iso={c.updatedAt} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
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
      {autoSent.isPending && <p className="muted">Loading…</p>}
      {autoSent.error && <p className="error">{autoSent.error.message}</p>}
      {autoSent.data && autoSent.data.length === 0 && (
        <p className="muted">Nothing was sent automatically yet.</p>
      )}
      {autoSent.data && autoSent.data.length > 0 && (
        <table className="cases">
          <thead>
            <tr>
              <th>Case</th>
              <th>Doctor</th>
              <th title="FDI tooth number">Tooth</th>
              <th>Policy</th>
              <th>Sent</th>
              <th>Outcome</th>
            </tr>
          </thead>
          <tbody>
            {autoSent.data.map((a) => (
              <tr key={a.caseId}>
                <td>
                  <Link to={`/lab/cases/${a.caseId}`}>{shortId(a.caseId)}</Link>
                </td>
                <td className="nowrap">{a.doctorName}</td>
                <td>{a.toothFdi}</td>
                <td>{a.policyNumber === null ? '—' : `#${a.policyNumber}`}</td>
                <td className="muted nowrap">
                  <ShortTime iso={a.sentAt} />
                </td>
                <td>
                  {a.choice ? formatStatus(a.choice) : formatStatus(a.status)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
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
    <section>
      <h2>Auto-send policies</h2>
      {policies.error && <p className="error">{policies.error.message}</p>}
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
              />{' '}
              <strong>#{p.number}</strong> {p.name}
            </label>{' '}
            <span className="muted">
              approved by {p.approvedBy} ·{' '}
              {p.enabled ? 'on' : 'off, cases go to review'}
            </span>
          </li>
        ))}
      </ul>
      {toggle.error && <p className="error">{toggle.error.message}</p>}
    </section>
  )
}
