import { type CaseDetail, useDentistLink } from '../api'
import { formatStatus } from '../format'
import { GuaranteeBadge } from './GuaranteeBadge'
import { ReviewEditor } from './ReviewEditor'

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})

export function DecisionPanel({ c }: { c: CaseDetail }) {
  const decision = c.decision
  const link = useDentistLink(c.id)
  const badge = (
    <GuaranteeBadge status={c.guaranteeStatus} toothFdi={c.toothFdi} />
  )

  if (!decision) {
    return (
      <section>
        <h2>Decision {badge}</h2>
        <p className="muted">No decision request yet.</p>
      </section>
    )
  }

  const openLink = (
    <>
      <button
        type="button"
        onClick={() => link.mutate()}
        disabled={link.isPending}
      >
        Open dentist view
      </button>
      {link.error && <span className="error"> {link.error.message}</span>}
    </>
  )

  let body
  if (decision.status === 'DRAFTING') {
    body = <p className="muted">Drafting…</p>
  } else if (decision.status === 'DRAFT_READY') {
    body = (
      <ReviewEditor
        key={JSON.stringify(decision.aiDraft?.draft ?? decision.draftError)}
        caseId={c.id}
        decision={decision}
      />
    )
  } else {
    const message = decision.finalMessage
    body = (
      <>
        {decision.approvalMode === 'AUTO_POLICY' && decision.policy ? (
          <p>
            Auto-sent under policy #{decision.policy.number}, approved by{' '}
            {decision.policy.approvedBy} on{' '}
            {dateFormat.format(new Date(decision.policy.approvedAt))}
          </p>
        ) : (
          decision.reviewedBy && <p>Reviewed and sent by {decision.reviewedBy}</p>
        )}
        {message && (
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
        {openLink}
      </>
    )
  }

  return (
    <section className="decision-panel">
      <h2>Decision {badge}</h2>
      {body}
    </section>
  )
}
