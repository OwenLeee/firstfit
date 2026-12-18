import { useLoader } from '@react-three/fiber'
import { useGLTF } from '@react-three/drei'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useParams } from 'react-router'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import {
  type DentistChoice,
  type DentistDecidedBy,
  type DentistRequestView,
  type DentistRescanReceivedView,
  type DentistResolvedView,
  useDentistDecision,
  useDentistView,
} from '../api'
import { HeatmapViewer, type Point3 } from '../viewer/HeatmapViewer'
import { ViewerErrorBoundary } from '../viewer/ViewerErrorBoundary'

const CHOICE_BY_KEY: Record<string, DentistChoice> = {
  rescan: 'RESCAN',
  proceed: 'PROCEED',
  call_me: 'CALL_ME',
}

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
    <main className="dentist">
      {query.isPending ? (
        <p className="muted">Loading…</p>
      ) : query.isError ? (
        <p className="error">Something went wrong. Please try again.</p>
      ) : query.data.kind === 'message' ? (
        <p className="dentist-message">{query.data.message}</p>
      ) : query.data.view.state === 'resolved' ? (
        <Resolved view={query.data.view} />
      ) : query.data.view.state === 'rescan_received' ? (
        <RescanReceived view={query.data.view} />
      ) : (
        <Request token={token} view={query.data.view} />
      )}
    </main>
  )
}

/** The rescan the dentist asked for came in and passed: nothing left to answer. */
function Resolved({ view }: { view: DentistResolvedView }) {
  return (
    <>
      <header>
        <p className="muted dentist-lab">
          {view.labName} · Case {view.caseRef}
        </p>
        <h1>Rescan received, all good</h1>
      </header>
      <div className="dentist-card" role="status">
        <p>The new scan passed the lab's check, so there's nothing more to do.</p>
      </div>
    </>
  )
}

/** The rescan came in but did not pass: nothing of the old scan, nothing to answer. */
function RescanReceived({ view }: { view: DentistRescanReceivedView }) {
  return (
    <>
      <header>
        <p className="muted dentist-lab">
          {view.labName} · Case {view.caseRef}
        </p>
        <h1>Rescan received; the lab will be in touch</h1>
      </header>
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
      <header>
        <p className="muted dentist-lab">
          {view.labName} · Case {view.caseRef}
        </p>
        <h1>{view.message.subject}</h1>
      </header>
      <p className="dentist-body">{view.message.body}</p>
      <Viewer token={token} view={view} />
      {recorded ? (
        <div className="dentist-card" role="status">
          <p>
            {decision.data && !conflict
              ? CONFIRMATION[recorded.choice]
              : `This choice was already recorded: ${recorded.label}`}
          </p>
        </div>
      ) : conflict ? (
        <div className="dentist-card" role="status">
          <p>This case is no longer waiting for a decision</p>
        </div>
      ) : (
        <>
          <fieldset className="dentist-who">
            <legend>Who is deciding?</legend>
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
          </fieldset>
          <div className="dentist-options">
            {view.message.options.map((o) => {
              const choice = CHOICE_BY_KEY[o.key]
              if (!choice) return null
              return (
                <button
                  key={o.key}
                  type="button"
                  className="dentist-option"
                  disabled={decision.isPending}
                  onClick={() => decision.mutate({ choice, decidedBy })}
                >
                  <strong>{o.label}</strong>
                  <span>{o.consequence}</span>
                </button>
              )
            })}
          </div>
          {decision.isError && (
            <p className="error" role="alert">
              Your choice was not sent. Please try again.
            </p>
          )}
        </>
      )}
    </>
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
  // A URL that failed to load is not reused after a reload.
  const [failed, setFailed] = useState<string | null>(null)
  const heatmapUrl = view.heatmapUrl === failed ? null : view.heatmapUrl

  if (!heatmapUrl) {
    return <p className="muted viewer-empty">The scan view is not available.</p>
  }

  const reload = async () => {
    useGLTF.clear(heatmapUrl)
    if (view.opposingUrl) useLoader.clear(STLLoader, view.opposingUrl)
    setFailed(heatmapUrl)
    await queryClient.invalidateQueries({ queryKey: ['dentist', token] })
    setFailed(null)
  }

  return (
    <div className="dentist-viewer">
      <ViewerErrorBoundary
        onRetry={reload}
        resetKeys={[heatmapUrl, view.opposingUrl]}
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
        />
      </ViewerErrorBoundary>
    </div>
  )
}
