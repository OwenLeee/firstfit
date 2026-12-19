import { useQueryClient } from '@tanstack/react-query'
import { lazy, Suspense, useState } from 'react'
import { useParams } from 'react-router'
import {
  type DentistChoice,
  type DentistDecidedBy,
  type DentistRequestView,
  type DentistRescanReceivedView,
  type DentistResolvedView,
  useDentistDecision,
  useDentistView,
} from '../api'
import { formatMeasured, formatMm } from '../format'
import { Glyph, Icon, type IconName } from '../ui/Glyph'
import { ToleranceBar } from '../ui/ToleranceBar'
import type { Point3 } from '../viewer/HeatmapViewer'
import { ViewerErrorBoundary } from '../viewer/ViewerErrorBoundary'
import { useStableFileUrl } from '../viewer/stable-url'

/** Set once the viewer's code has failed to load; only a page reload fetches it again. */
let viewerCodeFailed = false

// three.js is large: the measurement and the options must not wait for it.
const HeatmapViewer = lazy(async () => {
  try {
    return { default: (await import('../viewer/HeatmapViewer')).HeatmapViewer }
  } catch (error) {
    viewerCodeFailed = true
    throw error
  }
})

const CHOICE_BY_KEY: Record<string, DentistChoice> = {
  rescan: 'RESCAN',
  proceed: 'PROCEED',
  call_me: 'CALL_ME',
}

/** The icon on each option's button. */
const OPTION_ICON: Record<string, IconName> = {
  rescan: 'rescan',
  proceed: 'forward',
  call_me: 'phone',
}

/** The one scan a dentist link shows, standing in for a file id. */
const SCAN = 'scan'

const expiryFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

const CONFIRMATION: Record<DentistChoice, string> = {
  RESCAN: 'Thanks — rescan requested. The lab has been notified.',
  PROCEED: 'Thanks — the lab will proceed as is. The lab has been notified.',
  CALL_ME: 'Thanks — the lab will call you. The lab has been notified.',
}

/** The dentist's page behind a magic link. No lab navigation, no live stream. */
export function DentistPage() {
  const { token = '' } = useParams()
  const query = useDentistView(token)

  return (
    <div className="slip-page">
    <main className="dentist">
      {query.isPending ? (
        <p className="state" role="status">
          Loading…
        </p>
      ) : query.isError ? (
        <>
          <p className="dentist-message error" role="alert">
            <Glyph name="triangle" />
            Something went wrong. Please try again.
          </p>
          <button
            type="button"
            className="btn"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            {query.isFetching ? 'Trying again…' : 'Try again'}
          </button>
        </>
      ) : query.data.kind === 'message' ? (
        <p className="dentist-message">
          <Glyph name="octagon" />
          {query.data.message}
        </p>
      ) : query.data.view.state === 'resolved' ? (
        <Resolved view={query.data.view} />
      ) : query.data.view.state === 'rescan_received' ? (
        <RescanReceived view={query.data.view} />
      ) : (
        <Request token={token} view={query.data.view} />
      )}
    </main>
    </div>
  )
}

/** The rescan the dentist asked for came in and passed: nothing left to answer. */
function Resolved({ view }: { view: DentistResolvedView }) {
  return (
    <>
      <SlipHead view={view} />
      <h1>Rescan received, all good</h1>
      <div className="dentist-card is-done" role="status">
        <Glyph name="check" />
        <p>The new scan passed the lab's check, so there's nothing more to do.</p>
      </div>
    </>
  )
}

/** The rescan came in but did not pass: nothing of the old scan, nothing to answer. */
function RescanReceived({ view }: { view: DentistRescanReceivedView }) {
  return (
    <>
      <SlipHead view={view} />
      <h1>Rescan received; the lab will be in touch</h1>
    </>
  )
}

function Request({
  token,
  view,
}: {
  token: string
  view: DentistRequestView
}) {
  const decision = useDentistDecision(token)
  const [decidedBy, setDecidedBy] = useState<DentistDecidedBy>('DENTIST')
  const recorded = view.decision
  const conflict = decision.data?.kind === 'view' && decision.data.conflict

  return (
    <>
      <SlipHead view={view} />
      <h1>{view.message.subject}</h1>
      <Readout view={view} />
      {recorded ? (
        <div className="dentist-card is-done" role="status">
          <Glyph name="check" />
          <p>
            {decision.data && !conflict
              ? CONFIRMATION[recorded.choice]
              : `This choice was already recorded: ${recorded.label}`}
          </p>
        </div>
      ) : conflict ? (
        <div className="dentist-card" role="status">
          <Glyph name="octagon" />
          <p>This case is no longer waiting for a decision</p>
        </div>
      ) : (
        <>
          <fieldset className="dentist-who">
            <legend>Who is deciding?</legend>
            <div className="opts-r">
              {(['DENTIST', 'ASSISTANT'] as const).map((who) => (
                <label key={who}>
                  <input
                    type="radio"
                    name="who"
                    checked={decidedBy === who}
                    onChange={() => setDecidedBy(who)}
                  />
                  {who === 'DENTIST' ? 'Dentist' : 'Assistant'}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="dentist-options" role="group" aria-label="Your decision">
            {view.message.options.map((o) => {
              const choice = CHOICE_BY_KEY[o.key]
              if (!choice) return null
              return (
                <button
                  key={o.key}
                  type="button"
                  className={o.key === 'rescan' ? 'dentist-option primary' : 'dentist-option'}
                  disabled={decision.isPending}
                  onClick={() => decision.mutate({ choice, decidedBy })}
                >
                  <span className="t">
                    {o.label}
                    <Icon name={OPTION_ICON[o.key] ?? 'forward'} />
                  </span>
                  <span className="c">{o.consequence}</span>
                </button>
              )
            })}
          </div>
          {decision.isError && (
            <p className="dentist-message error" role="alert">
              <Glyph name="triangle" />
              Your choice was not sent. Please try again.
            </p>
          )}
        </>
      )}
      <p className="dentist-body">{view.message.body}</p>
      <Viewer token={token} view={view} />
      {!recorded && !conflict && (
        <p className="expiry">
          <Icon name="clock" />
          <span>
            This link works until{' '}
            <time dateTime={view.expiresAt}>
              {expiryFormat.format(new Date(view.expiresAt))}
            </time>
            .
          </span>
        </p>
      )}
    </>
  )
}

/** Who is asking, about which case. */
function SlipHead({ view }: { view: { labName: string; caseRef: string } }) {
  return (
    <header className="slip-from">
      <p className="dentist-lab">
        {view.labName} · Case {view.caseRef}
      </p>
    </header>
  )
}

/** The one measured fact, at hero size, against what is required. */
function Readout({ view }: { view: DentistRequestView }) {
  const m = view.minClearanceMm
  if (m === null) return null
  const measured = formatMeasured(m, view.thresholdMm)
  return (
    <div className="readout">
      <p className="hero num">
        {measured}
        <span className="unit">mm</span>
      </p>
      <p className="need">
        measured at the lowest point · <b>{formatMm(view.thresholdMm)} required</b>
      </p>
      <ToleranceBar
        measuredMm={m}
        requiredMm={view.thresholdMm}
        label={`${measured} mm measured; required ${formatMm(view.thresholdMm)}`}
      />
    </div>
  )
}

function Viewer({
  token,
  view,
}: {
  token: string
  view: DentistRequestView
}) {
  const queryClient = useQueryClient()
  // A URL that failed to load is replaced by the next fresh one.
  const [failed, setFailed] = useState<string | null>(null)
  // Every response re-signs the URL, the one that records the choice
  // included. The link shows a single scan, so keep the first URL and the
  // view does not reload and re-frame the mesh after the tap. (No URL yet
  // means no scan yet, so the first URL that arrives is taken.)
  const heatmapUrl = useStableFileUrl(
    view.heatmapUrl ? SCAN : null,
    view.heatmapUrl,
    failed,
  )

  if (!heatmapUrl) {
    return <p className="viewer-empty">The scan view is not available.</p>
  }

  // A failed scan download: drop the loaders' cached (rejected) entries and
  // refetch the link. The viewer remounts when a fresh URL arrives (the
  // boundary's resetKeys).
  const reload = async () => {
    // React keeps a failed import of the viewer's code, so reload the page.
    if (viewerCodeFailed) {
      window.location.reload()
      return
    }
    const { forgetLoaded } = await import('../viewer/forget-loaded')
    forgetLoaded({ heatmapUrl, opposingUrl: view.opposingUrl })
    setFailed(heatmapUrl)
    await queryClient.invalidateQueries({ queryKey: ['dentist', token] })
  }

  return (
    <div className="dentist-viewer drawing">
      <ViewerErrorBoundary onRetry={reload} resetKeys={[heatmapUrl]}>
        <Suspense
          fallback={
            <div className="viewer">
              <p className="viewer-loading" role="status">
                Loading 3D view…
              </p>
            </div>
          }
        >
          <HeatmapViewer
            heatmapUrl={heatmapUrl}
            opposingUrl={view.opposingUrl}
            thresholdMm={view.thresholdMm}
            minPoint={view.minPoint as Point3 | null}
            showOpposing={false}
            roi={{ center: view.roi.center as Point3, radius_mm: view.roi.radius_mm }}
            toothFdi={view.toothFdi}
            minClearanceMm={view.minClearanceMm}
            minClearanceText={
              view.minClearanceMm === null
                ? undefined
                : formatMeasured(view.minClearanceMm, view.thresholdMm)
            }
          />
        </Suspense>
      </ViewerErrorBoundary>
    </div>
  )
}
