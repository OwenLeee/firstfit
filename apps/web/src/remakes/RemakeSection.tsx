import { useId } from 'react'
import type { CaseDetail, RemakeView } from '../api'
import { formatDayTime } from '../format'
import { Glyph } from '../ui/Glyph'
import { EvidencePanel } from './EvidencePanel'
import { RemakeDecisionForm } from './RemakeDecisionForm'
import { OUTCOME_LABEL, SUGGESTION_LABEL, suggestionReason } from './labels'

/** A YYYY-MM-DD calendar date as "19 Dec 2026", read as a day, not an instant. */
function formatDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

/**
 * The remake logged on a shipped case: why it came back, what the lab's
 * guarantee policy suggests and why, the lab's decision (or the form to
 * record it), and the evidence from the original case.
 */
export function RemakeSection({
  c,
  remake: r,
  onReloadCase,
}: {
  c: CaseDetail
  remake: RemakeView
  onReloadCase: () => Promise<unknown>
}) {
  const headingId = useId()
  return (
    <section className="remake" aria-labelledby={headingId}>
      <div className="sec-h">
        <h2 id={headingId}>Remake</h2>
        <span className="meta">
          Logged by {r.loggedBy} at {formatDayTime(r.loggedAt)}
        </span>
      </div>
      <div className="remake-body">
        <div className="remake-main">
          <dl className="remake-fields">
            <div>
              <dt>Reason</dt>
              <dd>{r.reasonLabel}</dd>
            </div>
            <div>
              <dt>Requested on</dt>
              <dd className="num">{formatDay(r.requestedOn)}</dd>
            </div>
            {r.note && (
              <div>
                <dt>Note</dt>
                <dd className="remake-note">{r.note}</dd>
              </div>
            )}
            <div>
              <dt>Suggestion</dt>
              <dd>
                <b>{SUGGESTION_LABEL(r.suggestion.kind, r.suggestion.chargeRatePct)}</b>
                <p className="remake-why">
                  {suggestionReason(r.suggestion.basis, r.reasonLabel)}
                </p>
              </dd>
            </div>
          </dl>
          {r.decision ? (
            <RecordedDecision decision={r.decision} />
          ) : (
            <RemakeDecisionForm key={r.id} caseId={c.id} remake={r} />
          )}
        </div>
        <EvidencePanel c={c} remake={r} onReloadCase={onReloadCase} />
      </div>
    </section>
  )
}

function RecordedDecision({
  decision: d,
}: {
  decision: NonNullable<RemakeView['decision']>
}) {
  return (
    <div className="remake-decided">
      <dl className="remake-fields">
        <div>
          <dt>Decision</dt>
          <dd>
            <b>{OUTCOME_LABEL[d.outcome]}</b>
          </dd>
        </div>
        {d.chargeRatePct !== null && (
          <div>
            <dt>Rate charged</dt>
            <dd className="num">{d.chargeRatePct}%</dd>
          </div>
        )}
        {d.note && (
          <div>
            <dt>Note</dt>
            <dd className="remake-note">{d.note}</dd>
          </div>
        )}
      </dl>
      <p className="remake-by">
        Decided by {d.decidedBy} at {formatDayTime(d.decidedAt)}
      </p>
      {d.override && (
        <p>
          <span className="stamp s-neutral">
            <Glyph name="diamond" />
            Differs from the suggestion
          </span>
        </p>
      )}
    </div>
  )
}
