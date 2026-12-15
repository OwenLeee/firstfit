import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { type CaseDetail, useCase, useRetryQc } from '../api'
import { formatMm, formatStatus } from '../format'
import { HeatmapViewer, type Point3 } from '../viewer/HeatmapViewer'
import { useStableFileUrl } from '../viewer/stable-url'

const HASH_CHARS = 8

export function CaseDetailPage() {
  const { id = '' } = useParams()
  const { data, error, isPending } = useCase(id)

  return (
    <main className="page">
      <p>
        <Link to="/lab/cases">← All cases</Link>
      </p>
      {isPending && <p className="muted">Loading case…</p>}
      {error && <p className="error">{error.message}</p>}
      {data && <CaseDetailView key={data.id} c={data} />}
    </main>
  )
}

function CaseDetailView({ c }: { c: CaseDetail }) {
  const [thresholdMm, setThresholdMm] = useState(c.thresholdMm)
  const [showOpposing, setShowOpposing] = useState(true)
  const retry = useRetryQc(c.id)
  const heatmapUrl = useStableFileUrl(c.heatmapFileId, c.heatmapUrl)
  const opposingUrl = useStableFileUrl(c.opposingFileId, c.opposingUrl)

  return (
    <>
      <header className="case-header">
        <h1>
          Case · tooth {c.toothFdi}{' '}
          <span className={`status status-${c.status}`}>
            {formatStatus(c.status)}
          </span>
        </h1>
        <p>
          Min clearance <strong>{formatMm(c.minClearanceMm)}</strong> ·
          threshold {formatMm(c.thresholdMm)}
        </p>
        {c.qcError && (
          <div className="qc-error">
            <span className="error">QC failed: {c.qcError}</span>
            <button
              type="button"
              onClick={() => retry.mutate()}
              disabled={retry.isPending}
            >
              {retry.isPending ? 'Retrying…' : 'Retry QC'}
            </button>
            {retry.error && (
              <span className="error">{retry.error.message}</span>
            )}
          </div>
        )}
      </header>

      <section className="viewer-panel">
        <div className="viewer-controls">
          <label>
            Threshold {thresholdMm.toFixed(1)} mm
            <input
              type="range"
              min={0.5}
              max={2.0}
              step={0.1}
              value={thresholdMm}
              onChange={(e) => setThresholdMm(Number(e.target.value))}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={showOpposing}
              onChange={(e) => setShowOpposing(e.target.checked)}
              disabled={!opposingUrl}
            />
            Show opposing arch
          </label>
          <Legend />
        </div>
        {heatmapUrl ? (
          <HeatmapViewer
            heatmapUrl={heatmapUrl}
            opposingUrl={opposingUrl}
            thresholdMm={thresholdMm}
            minPoint={c.minPoint as Point3 | null}
            showOpposing={showOpposing}
          />
        ) : (
          <p className="muted viewer-empty">
            No heatmap yet — it appears once QC has run.
          </p>
        )}
      </section>

      <section>
        <h2>Findings</h2>
        {c.findings.length === 0 ? (
          <p className="muted">No findings.</p>
        ) : (
          <ul>
            {c.findings.map((f) => (
              <li key={f.id}>
                {f.type.toLowerCase()} · {formatMm(f.measuredMm)} measured vs{' '}
                {formatMm(f.thresholdMm)} required ·{' '}
                <span className={`severity severity-${f.severity}`}>
                  {f.severity.toLowerCase()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2>
          Event log{' '}
          {c.chain.valid ? (
            <span className="badge ok">Chain verified ✓</span>
          ) : (
            <span className="badge bad">
              Chain verified ✗ (broken at #{c.chain.brokenAtSeq})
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
            {c.events.map((e) => (
              <tr key={e.seq}>
                <td>{e.seq}</td>
                <td>
                  {e.fromStatus ? formatStatus(e.fromStatus) : '—'} →{' '}
                  {formatStatus(e.toStatus)}
                </td>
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
    </>
  )
}

function Legend() {
  return (
    <ul className="legend">
      <li>
        <i className="swatch red" /> below threshold
      </li>
      <li>
        <i className="swatch amber" /> within 0.5 mm above
      </li>
      <li>
        <i className="swatch green" /> clear
      </li>
      <li>
        <i className="swatch neutral" /> outside ROI
      </li>
    </ul>
  )
}
