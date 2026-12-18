import { useEffect, useRef, useState } from 'react'
import {
  type CaseDecision,
  type CaseDetail,
  useDentistLink,
  useSendDecision,
} from '../api'
import { formatMm, formatStatus } from '../format'
import { GuaranteeBadge } from './GuaranteeBadge'
import { ReviewEditor } from './ReviewEditor'

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

export function DecisionPanel({ c }: { c: CaseDetail }) {
  const decision = c.decision
  const badge = (
    <GuaranteeBadge status={c.guaranteeStatus} toothFdi={c.toothFdi} />
  )

  return (
    <section className="decision-panel">
      <h2>Decision {badge}</h2>
      {decision ? (
        // Keyed: a link from one decision is never shown for the next.
        <DecisionBody
          key={decision.id}
          caseId={c.id}
          decision={decision}
          rescanClearanceMm={
            c.status === 'QC_PASSED' && decision.choice === 'RESCAN'
              ? c.minClearanceMm
              : null
          }
        />
      ) : (
        <p className="muted">No decision request yet.</p>
      )}
    </section>
  )
}

function DecisionBody({
  caseId,
  decision,
  rescanClearanceMm,
}: {
  caseId: string
  decision: CaseDecision
  /** Set when the rescan the dentist chose has since passed QC. */
  rescanClearanceMm: number | null
}) {
  const send = useSendDecision(caseId)
  const redraftedAt = useRedraftedAt(decision.status)
  const link = useDentistLink(caseId)

  // The newest link this page was given: by the send, or by a reissue after it.
  const latest =
    link.data && link.submittedAt >= send.submittedAt ? link.data : send.data
  const dentistLink = decision.status === 'SENT' && (
    <div className="dentist-link">
      {latest && <LinkActions key={latest.dentistUrl} url={latest.dentistUrl} />}
      <p>
        <button
          type="button"
          onClick={() => link.mutate()}
          disabled={link.isPending}
        >
          Issue new dentist link
        </button>{' '}
        <span className="muted">
          Each click creates a new link; older links stop working.
        </span>
        {link.error && <span className="error"> {link.error.message}</span>}
      </p>
    </div>
  )

  if (decision.status === 'DRAFTING') {
    return <p className="muted">Drafting…</p>
  }
  if (decision.status === 'DRAFT_READY') {
    return (
      <ReviewEditor
        key={JSON.stringify(decision.aiDraft?.draft ?? decision.draftError)}
        caseId={caseId}
        decision={decision}
        send={send}
        redraftedAt={redraftedAt}
      />
    )
  }
  const message = decision.finalMessage
  const sentMessage = message && (
    <blockquote className="sent-message">
      <strong>{message.subject}</strong>
      <p>{message.body}</p>
      <ul>
        {message.options.map((o) => (
          <li key={o.key}>
            {o.label} <span className="muted">— {o.consequence}</span>
          </li>
        ))}
      </ul>
    </blockquote>
  )
  return (
    <>
      {rescanClearanceMm !== null && (
        <p>Resolved by rescan, {formatMm(rescanClearanceMm)}</p>
      )}
      {decision.approvalMode === 'AUTO_POLICY' && decision.policy ? (
        <p>
          Auto-sent under policy #{decision.policy.number}, approved by{' '}
          {decision.policy.approvedBy} on{' '}
          {dateFormat.format(new Date(decision.policy.approvedAt))}
        </p>
      ) : (
        decision.reviewedBy && <p>Reviewed and sent by {decision.reviewedBy}</p>
      )}
      {rescanClearanceMm !== null && sentMessage ? (
        <details className="earlier-message">
          <summary>Earlier message to the dentist</summary>
          {sentMessage}
        </details>
      ) : (
        sentMessage
      )}
      {decision.choice && decision.decidedAt ? (
        <p>
          <strong>{formatStatus(decision.choice)}</strong> chosen by{' '}
          {decision.decidedBy
            ? formatStatus(decision.decidedBy).toLowerCase()
            : 'the dentist'}{' '}
          on {new Date(decision.decidedAt).toLocaleString()}
        </p>
      ) : decision.status === 'EXPIRED' ? (
        <p className="error">The link expired without a decision.</p>
      ) : (
        <p className="muted">Waiting for the dentist.</p>
      )}
      {dentistLink}
    </>
  )
}

/** The current dentist link: copy it, or open it in a new tab. */
function LinkActions({ url }: { url: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <p>
      <span className="dentist-url">{url}</span>{' '}
      <button
        type="button"
        onClick={() =>
          navigator.clipboard.writeText(url).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }
      >
        {copied ? 'Copied' : 'Copy'}
      </button>{' '}
      <a href={url} target="_blank" rel="noopener noreferrer">
        Open link
      </a>
    </p>
  )
}

/**
 * When the last redraft finished: the editor remounts or stays as is when the
 * new text matches the old, so the panel notes the time the draft came back.
 */
function useRedraftedAt(status: CaseDecision['status']): Date | null {
  const [at, setAt] = useState<Date | null>(null)
  const seen = useRef({ ready: status === 'DRAFT_READY', redrafting: false })
  useEffect(() => {
    const s = seen.current
    if (status === 'DRAFTING' && s.ready) s.redrafting = true
    if (status === 'DRAFT_READY') {
      if (s.redrafting) setAt(new Date())
      s.redrafting = false
      s.ready = true
    }
  }, [status])
  return at
}
