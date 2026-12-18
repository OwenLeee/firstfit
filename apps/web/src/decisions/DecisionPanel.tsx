import { useEffect, useRef, useState } from 'react'
import {
  type CaseDecision,
  type CaseDetail,
  useDentistLink,
  useSendDecision,
} from '../api'
import { formatMm, formatStatus } from '../format'
import { Glyph, Icon } from '../ui/Glyph'
import { ReviewEditor } from './ReviewEditor'

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

const dateTimeFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

/** The option key each recorded choice answers. */
const CHOICE_KEY: Record<NonNullable<CaseDecision['choice']>, string> = {
  RESCAN: 'rescan',
  PROCEED: 'proceed',
  CALL_ME: 'call_me',
}

export function DecisionPanel({ c }: { c: CaseDetail }) {
  const decision = c.decision
  const expires =
    decision?.status === 'SENT' && decision.tokenExpiresAt
      ? new Date(decision.tokenExpiresAt)
      : null

  return (
    <section className="decision-panel" aria-labelledby="decision-h">
      <div className="sec-h">
        <h2 id="decision-h">Decision</h2>
        {expires && (
          <span className="meta">
            Link works until{' '}
            <time dateTime={expires.toISOString()}>{dateTimeFormat.format(expires)}</time>
          </span>
        )}
      </div>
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
        <p className="state">No decision request yet.</p>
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
      <div className="linkbar">
        <button
          type="button"
          className="btn"
          onClick={() => link.mutate()}
          disabled={link.isPending}
        >
          <Icon name="link" />
          Issue new dentist link
        </button>
        {latest && <LinkActions key={latest.dentistUrl} url={latest.dentistUrl} />}
        {latest && <span className="dentist-url">{latest.dentistUrl}</span>}
        <span className="hint">
          Each click creates a new link; older links stop working.
        </span>
        {link.error && (
          <span className="hint error" role="alert">
            {link.error.message}
          </span>
        )}
      </div>
    </div>
  )

  if (decision.status === 'DRAFTING') {
    return (
      <p className="state" role="status">
        Drafting…
      </p>
    )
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
  const chosenKey = decision.choice ? CHOICE_KEY[decision.choice] : null
  const sentMessage = message && (
    <>
      <blockquote className="sent-message msg">
        <strong>{message.subject}</strong>
        <p>{message.body}</p>
      </blockquote>
      <ul className="opts" aria-label="Options sent to the dentist">
        {message.options.map((o) => (
          <li key={o.key} className={o.key === chosenKey ? 'is-chosen' : undefined}>
            <span className="box">
              {o.key === chosenKey && (
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  <path d="m3.5 8.2 3 3 6-6.4" />
                </svg>
              )}
            </span>
            <span className="lbl">
              {o.label}
              {o.key === chosenKey && <span className="sr-only"> (chosen)</span>}
            </span>
            <span className="cons">{o.consequence}</span>
          </li>
        ))}
      </ul>
    </>
  )
  return (
    <>
      {rescanClearanceMm !== null && (
        <p className="resolved-line">
          <Glyph name="check" />
          Resolved by rescan, {formatMm(rescanClearanceMm)}
        </p>
      )}
      {decision.approvalMode === 'AUTO_POLICY' && decision.policy ? (
        <p className="dispo-meta">
          <Icon name="policy" />
          <span>
            Auto-sent under policy #{decision.policy.number}, approved by{' '}
            {decision.policy.approvedBy} on{' '}
            {dateFormat.format(new Date(decision.policy.approvedAt))}
          </span>
        </p>
      ) : (
        decision.reviewedBy && (
          <p className="dispo-meta">
            <Icon name="person" />
            <span>Reviewed and sent by {decision.reviewedBy}</span>
          </p>
        )
      )}
      {rescanClearanceMm !== null && sentMessage ? (
        <details className="earlier-message">
          <summary>
            <Icon name="chevron" />
            Earlier message to the dentist
          </summary>
          {sentMessage}
        </details>
      ) : (
        sentMessage
      )}
      <dl className="signoff">
        <div>
          <dt>Decided by</dt>
          {decision.choice && decision.decidedAt ? (
            <dd>
              {decision.decidedBy ? formatStatus(decision.decidedBy) : 'The dentist'}
            </dd>
          ) : (
            <dd className="is-waiting">Not yet signed</dd>
          )}
        </div>
        <div>
          <dt>Decided at</dt>
          {decision.choice && decision.decidedAt ? (
            <dd className="num">
              <time dateTime={decision.decidedAt}>
                {dateTimeFormat.format(new Date(decision.decidedAt))}
              </time>
            </dd>
          ) : (
            <dd className="is-waiting">Waiting</dd>
          )}
        </div>
      </dl>
      {decision.choice && decision.decidedAt ? (
        <p className="decided-line">
          <strong>{formatStatus(decision.choice)}</strong> chosen by{' '}
          {decision.decidedBy
            ? formatStatus(decision.decidedBy).toLowerCase()
            : 'the dentist'}
        </p>
      ) : decision.status === 'EXPIRED' ? (
        <p className="decided-line error">
          The link expired without a decision.
        </p>
      ) : (
        <p className="decided-line">Waiting for the dentist.</p>
      )}
      {dentistLink}
    </>
  )
}

/** The current dentist link: copy it, or open it in a new tab. */
function LinkActions({ url }: { url: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <>
      <button
        type="button"
        className="btn btn--quiet"
        onClick={() =>
          navigator.clipboard.writeText(url).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }
      >
        <Icon name="copy" />
        {copied ? 'Copied' : 'Copy'}
      </button>
      <a className="btn btn--quiet" href={url} target="_blank" rel="noopener noreferrer">
        <Icon name="open" />
        Open link
      </a>
    </>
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
