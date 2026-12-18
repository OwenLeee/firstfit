import { useGLTF } from '@react-three/drei'
import { useLoader } from '@react-three/fiber'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { type CaseDetail, useCase, useRetryQc } from '../api'
import { CaseTimeline } from '../cases/CaseTimeline'
import { DecisionPanel } from '../decisions/DecisionPanel'
import { formatMm, formatStatus } from '../format'
import { RxCard } from '../rx/RxCard'
import { HeatmapViewer, type Point3 } from '../viewer/HeatmapViewer'
import { ViewerErrorBoundary } from '../viewer/ViewerErrorBoundary'
import { useStableFileUrl } from '../viewer/stable-url'

const HASH_CHARS = 8

export function CaseDetailPage() {
  const { id = '' } = useParams()
  const { data, error, isPending, refetch } = useCase(id)

  return (
    <main className="page">
      <p>
        <Link to="/lab/cases">← All cases</Link>
      </p>
      {isPending && <p className="muted">Loading case…</p>}
      {error && <p className="error">{error.message}</p>}
      {data && (
        <CaseDetailView key={data.id} c={data} onReloadCase={() => refetch()} />
      )}
    </main>
  )
}

function CaseDetailView({
  c,
  onReloadCase,
}: {
  c: CaseDetail
  onReloadCase: () => Promise<unknown>
}) {
  const retry = useRetryQc(c.id)
  return (
    <>
      <header className="case-header">
        <h1>
          Case · tooth {c.toothFdi}{' '}
          <span className={`status status-${c.status}`}>
            {formatStatus(c.status)}
          </span>
        </h1>
        <p className="muted">
          {c.doctorName}
          {c.material ? ` · ${formatStatus(c.material)}` : ''}
        </p>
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

      <CaseTimeline timeline={c.timeline} />
      <RxCard c={c} />
      <DecisionPanel c={c} />

      <ViewerPanel key={c.thresholdMm} c={c} onReloadCase={onReloadCase} />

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

/** Keyed on the case threshold so the slider re-initialises when it changes. */
function ViewerPanel({
  c,
  onReloadCase,
}: {
  c: CaseDetail
  onReloadCase: () => Promise<unknown>
}) {
  const [thresholdMm, setThresholdMm] = useState(c.thresholdMm)
  const [showOpposing, setShowOpposing] = useState(false)
  // URLs that failed to load; the hooks below refuse to keep them.
  const [failed, setFailed] = useState<{
    heatmap: string | null
    opposing: string | null
  }>({ heatmap: null, opposing: null })
  const heatmapUrl = useStableFileUrl(
    c.heatmapFileId,
    c.heatmapUrl,
    failed.heatmap,
  )
  const opposingUrl = useStableFileUrl(
    c.opposingFileId,
    c.opposingUrl,
    failed.opposing,
  )

  // Drop the loaders' cached (possibly rejected) entries and refetch the case.
  // The viewer remounts when fresh URLs arrive (the boundary's resetKeys).
  const reload = async () => {
    if (heatmapUrl) useGLTF.clear(heatmapUrl)
    if (opposingUrl) useLoader.clear(STLLoader, opposingUrl)
    setFailed({ heatmap: heatmapUrl, opposing: opposingUrl })
    await onReloadCase()
  }

  return (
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
        <ViewerErrorBoundary
          onRetry={reload}
          resetKeys={[heatmapUrl, opposingUrl]}
        >
          <HeatmapViewer
            heatmapUrl={heatmapUrl}
            opposingUrl={opposingUrl}
            thresholdMm={thresholdMm}
            minPoint={c.minPoint as Point3 | null}
            showOpposing={showOpposing}
            roi={{ center: c.roi.center as Point3, radius_mm: c.roi.radius_mm }}
            toothFdi={c.toothFdi}
            minClearanceMm={c.minClearanceMm}
          />
        </ViewerErrorBoundary>
      ) : (
        <p className="muted viewer-empty">
          No heatmap yet — it appears once QC has run.
        </p>
      )}
    </section>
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
