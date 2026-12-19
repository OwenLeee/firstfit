import { useState } from 'react'
import { Link, useLocation, useParams } from 'react-router'
import { type CaseDetail, HttpError, useCase, useRetryQc } from '../api'
import { CaseNoticeBanner, CaseNoticeProvider } from '../cases/CaseNotice'
import { CaseTimeline } from '../cases/CaseTimeline'
import { EventLog } from '../cases/EventLog'
import { FindingsList } from '../cases/FindingsList'
import { DecisionPanel } from '../decisions/DecisionPanel'
import { DraftEditsProvider } from '../decisions/DraftEditsProvider'
import { FollowUpForm } from '../decisions/FollowUpForm'
import { GuaranteeBadge } from '../decisions/GuaranteeBadge'
import {
  formatDeviation,
  formatMm,
  formatShortfall,
  formatThreshold,
  openRange,
  shortId,
  shownMm,
} from '../format'
import { RemakeSection } from '../remakes/RemakeSection'
import { ShippingPanel } from '../remakes/ShippingPanel'
import { RxCard } from '../rx/RxCard'
import { Glyph, Icon } from '../ui/Glyph'
import { LoadError } from '../ui/LoadError'
import { StatusStamp, Verdict, type VerdictKind } from '../ui/StatusStamp'
import { ToleranceBar, ToleranceScale } from '../ui/ToleranceBar'
import { ViewerPanel } from '../viewer/ViewerPanel'
import { listReturnPath } from './list-return'

const receivedFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

export function CaseDetailPage() {
  const { id = '' } = useParams()
  const { state } = useLocation()
  const { data, error, isPending, isFetching, refetch } = useCase(id)
  const notFound = error instanceof HttpError && error.status === 404

  return (
    <main className="page page--report">
      <Link to={listReturnPath(state)} className="crumbs">
        <Icon name="back" />
        All cases
      </Link>
      {isPending && (
        <p className="state" role="status">
          Loading case…
        </p>
      )}
      {notFound ? (
        <p className="state error" role="alert">
          There is no case at this address.
        </p>
      ) : (
        error && (
          <LoadError
            message={error.message}
            onRetry={() => void refetch()}
            retrying={isFetching}
          />
        )
      )}
      {data && (
        // One notice per case page: it outlives the forms, and leaving drops it.
        <CaseNoticeProvider key={data.id}>
          <CaseDetailView c={data} onReloadCase={() => refetch()} />
        </CaseNoticeProvider>
      )}
    </main>
  )
}

/**
 * What QC recorded against the case's own minimum: pass or flag. None while
 * the scan is unmeasured or the minimum still depends on the material.
 */
function recordedVerdict(c: CaseDetail): VerdictKind | null {
  if (c.minClearanceMm === null || openRange(c)) return null
  const required = c.thresholdRangeMm ? c.thresholdRangeMm.min : c.thresholdMm
  return c.minClearanceMm < required ? 'flag' : 'pass'
}

function CaseDetailView({
  c,
  onReloadCase,
}: {
  c: CaseDetail
  onReloadCase: () => Promise<unknown>
}) {
  const retry = useRetryQc(c.id)
  const verdict = recordedVerdict(c)
  return (
    <>
      <header className="report-head">
        <div>
          <h1>
            Clearance inspection report <span className="mono">{shortId(c.id)}</span>
          </h1>
          {c.synthetic && <p className="synthetic-cap">Synthetic case</p>}
          <dl className="hdr-fields">
            <div>
              <dt>Doctor</dt>
              <dd>
                <Link to={`/lab/doctors/${c.doctorId}`}>{c.doctorName}</Link>
              </dd>
            </div>
            <div>
              <dt>Tooth</dt>
              <dd className="num">
                {c.toothFdi} <small>FDI</small>
              </dd>
            </div>
            <div>
              <dt>Material</dt>
              <dd>{c.materialName ?? <span className="muted">Unresolved</span>}</dd>
            </div>
            <div>
              <dt>Required minimum</dt>
              <dd className="num">{formatThreshold(c.thresholdMm, c.thresholdRangeMm)}</dd>
            </div>
            <div>
              <dt>Received</dt>
              <dd className="num">
                <time dateTime={c.createdAt}>
                  {receivedFormat.format(new Date(c.createdAt))}
                </time>
              </dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>
                <StatusStamp status={c.status} />
              </dd>
            </div>
          </dl>
        </div>
        {verdict && (
          <div className="hdr-stamp">
            <Verdict kind={verdict} large />
            <span className="cap">Recorded QC result</span>
          </div>
        )}
      </header>
      {c.qcError && (
        <div className="qc-error" role="alert">
          <span>
            <Glyph name="triangle" />
            QC failed: {c.qcError}
          </span>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => retry.mutate()}
            disabled={retry.isPending}
          >
            {retry.isPending ? 'Retrying…' : 'Retry QC'}
          </button>
          {retry.error && <span className="error">{retry.error.message}</span>}
        </div>
      )}

      <DraftEditsProvider>
        <CaseNoticeBanner />
        {c.remake && (
          <RemakeSection c={c} remake={c.remake} onReloadCase={onReloadCase} />
        )}
        {/* Keyed on the case minimum so the slider re-initialises when it changes. */}
        <ReportSheet key={c.thresholdMm} c={c} onReloadCase={onReloadCase} />
      </DraftEditsProvider>
    </>
  )
}

/**
 * The sheet under the header. One slider drives the heatmap, the measured
 * callout and the result together; the recorded result does not change.
 */
function ReportSheet({
  c,
  onReloadCase,
}: {
  c: CaseDetail
  onReloadCase: () => Promise<unknown>
}) {
  const [thresholdMm, setThresholdMm] = useState(c.thresholdMm)
  const previewing = thresholdMm !== c.thresholdMm
  // A remake shows the scan in its evidence: one 3D view per page.
  const scanInRemake = c.remake !== null
  return (
    <div className={scanInRemake ? 'sheet-grid sheet-grid--no-scan' : 'sheet-grid'}>
      {!scanInRemake && (
        <ViewerPanel
          c={c}
          thresholdMm={thresholdMm}
          previewing={previewing}
          onThreshold={setThresholdMm}
          onReloadCase={onReloadCase}
        />
      )}

      <div className="a-meas col">
        <Measurement c={c} thresholdMm={thresholdMm} previewing={previewing} />
        <section aria-labelledby="findings-h">
          <div className="sec-h">
            <h2 id="findings-h">Findings and guarantee</h2>
          </div>
          <div className="facts">
            <div className="fact">
              <h3>Findings</h3>
              <FindingsList findings={c.findings} rx={c.rx} events={c.events} />
            </div>
            <div className="fact">
              <h3>Guarantee status</h3>
              <p className="guar-line">
                {c.guaranteeStatus === 'NOT_APPLICABLE' ? (
                  <span className="guar-none">Not yet decided.</span>
                ) : (
                  <GuaranteeBadge status={c.guaranteeStatus} toothFdi={c.toothFdi} />
                )}
              </p>
              <p>Covers insufficient occlusal clearance on tooth {c.toothFdi} only.</p>
            </div>
          </div>
        </section>
      </div>

      <div className="a-dispo">
        <DecisionPanel c={c} />
        {c.status === 'FOLLOW_UP' && <FollowUpForm key={c.decision?.id} c={c} />}
        <ShippingPanel c={c} />
      </div>
      <div className="a-rx">
        <RxCard c={c} />
      </div>
      <div className="a-log">
        <CaseTimeline timeline={c.timeline} />
      </div>
      <div className="a-events">
        <EventLog events={c.events} chain={c.chain} />
      </div>
    </div>
  )
}

/** Millimetres between two values, rounded to the hundredth shown. */
const gap = (a: number, b: number) => Math.round(Math.abs(a - b) * 100) / 100

/** The measured value against the minimum the slider sets. */
function Measurement({
  c,
  thresholdMm,
  previewing,
}: {
  c: CaseDetail
  thresholdMm: number
  previewing: boolean
}) {
  const m = c.minClearanceMm
  // While the material is open, the recorded minimum is a range.
  const range = previewing ? null : openRange(c)
  const required = range ? range.min : thresholdMm
  const short = m !== null && m < required
  const undecided = m !== null && range !== null && m >= range.min && m < range.max
  const requiredText = range
    ? formatThreshold(c.thresholdMm, range)
    : formatMm(thresholdMm)
  // As many decimals as keep a value under the minimum from showing as equal to it.
  const shown = m === null ? null : shownMm(m, required)
  const measuredText = shown ? shown.measured.toFixed(shown.decimals) : ''
  return (
    <section aria-labelledby="measure-h">
      <div className="sec-h">
        <h2 id="measure-h">Measurement</h2>
        <span className="meta">Against {requiredText} required</span>
      </div>
      <div className="record">
        <div className="rec-h">
          <span className="balloon" aria-hidden="true">
            1
          </span>
          <div>
            <b>Minimum clearance</b>
            <small>Lowest point on the scan, marked 1 on the view</small>
          </div>
        </div>
        <div className="rec-read">
          {m === null ? (
            <p className="rec-hero is-pending">Not measured yet</p>
          ) : (
            <p className="rec-hero num">
              {measuredText}
              <span className="unit">mm</span>
            </p>
          )}
          <dl className="rec-fields">
            <div>
              <dt>Required</dt>
              <dd className="num">
                {range
                  ? `${formatMm(range.min)} to ${formatMm(range.max)}`
                  : `≥ ${formatMm(required)}`}
              </dd>
            </div>
            {m !== null && !range && (
              <div>
                <dt>Deviation</dt>
                <dd className={short ? 'num is-neg' : 'num'}>
                  {formatDeviation(m, required)}
                </dd>
              </div>
            )}
            {m !== null && (
              <div>
                <dt>Result</dt>
                <dd>
                  {undecided ? (
                    <span className="stamp s-neutral">
                      <Glyph name="diamond" />
                      Depends on material
                    </span>
                  ) : (
                    <Verdict kind={short ? 'flag' : 'pass'} />
                  )}
                </dd>
              </div>
            )}
          </dl>
        </div>
        <div className="rec-tol">
          <ToleranceBar
            measuredMm={m}
            requiredMm={required}
            requiredMaxMm={range ? range.max : null}
            label={
              m === null
                ? `Not measured yet; required ${requiredText}`
                : `${measuredText} mm measured; required ${requiredText}`
            }
          />
          <ToleranceScale />
        </div>
      </div>
      {m !== null && (
        <p className="verdict-line" aria-live="polite">
          {range ? (
            <>
              The minimum point measures <b className="num">{measuredText} mm</b>; the
              required minimum depends on the material.
            </>
          ) : short ? (
            <>
              At <b className="num">{formatMm(required)}</b>, the minimum point is{' '}
              <b className="num">{formatShortfall(m, required)}</b> short.
            </>
          ) : (
            <>
              At <b className="num">{formatMm(required)}</b>, the minimum point meets the
              requirement with <b className="num">{formatMm(gap(m, required))}</b> to
              spare.
            </>
          )}
        </p>
      )}
    </section>
  )
}
