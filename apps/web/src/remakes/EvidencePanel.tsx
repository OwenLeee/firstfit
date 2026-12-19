import { useId } from 'react'
import type { CaseDetail, RemakeView } from '../api'
import { GuaranteeBadge } from '../decisions/GuaranteeBadge'
import { formatDayTime, formatFinding, formatMm } from '../format'
import { Glyph } from '../ui/Glyph'
import { ViewerPanel } from '../viewer/ViewerPanel'
import { CHOICE_LABEL, DECIDED_BY_LABEL } from './labels'

/**
 * What the original case recorded, as it stood: the scan at the minimum it
 * was measured against, the clearance finding, the dentist's decision and
 * the message it answered, a call the lab wrote down, the guarantee when it
 * shipped, and whether the case log still verifies.
 */
export function EvidencePanel({
  c,
  remake,
  onReloadCase,
}: {
  c: CaseDetail
  remake: RemakeView
  onReloadCase: () => Promise<unknown>
}) {
  const ids = { panel: useId(), decision: useId(), call: useId() }
  const ev = remake.evidence
  const clearance = ev.findings.filter((f) => f.type === 'CLEARANCE')
  return (
    <section className="evidence" aria-labelledby={ids.panel}>
      <div className="sec-h">
        <h3 id={ids.panel}>Evidence from the original case</h3>
      </div>
      {ev.qcRun === null ? (
        <p className="evidence-none">No QC record for this case</p>
      ) : (
        <div className="evidence-grid">
          <ViewerPanel
            c={c}
            className="ev-scan"
            fixedThresholdMm={ev.qcRun.thresholdMm ?? c.thresholdMm}
            onReloadCase={onReloadCase}
          />
          <div className="evidence-facts">
            <div className="fact">
              <h4>Clearance finding</h4>
              {clearance.length > 0 ? (
                <ul className="evidence-list">
                  {clearance.map((f) => (
                    <li key={f.id}>{formatFinding(f)}</li>
                  ))}
                </ul>
              ) : (
                <p>
                  None. Minimum clearance{' '}
                  <span className="num">{formatMm(ev.qcRun.minClearanceMm)}</span>
                  {ev.qcRun.thresholdMm !== null && (
                    <>
                      {' '}
                      against{' '}
                      <span className="num">{formatMm(ev.qcRun.thresholdMm)}</span>{' '}
                      required
                    </>
                  )}
                  .
                </p>
              )}
            </div>
          </div>
        </div>
      )}
      <div className="fact">
        <h4>Guarantee when the case shipped</h4>
        <p className="guar-line">
          {ev.shippedGuaranteeStatus === null ||
          ev.shippedGuaranteeStatus === 'NOT_APPLICABLE' ? (
            <span className="guar-none">Not settled.</span>
          ) : (
            <GuaranteeBadge status={ev.shippedGuaranteeStatus} toothFdi={c.toothFdi} />
          )}
        </p>
      </div>
      {ev.dentistDecision && (
        <section className="fact evidence-record" aria-labelledby={ids.decision}>
          <h4 id={ids.decision}>Dentist decision</h4>
          <dl className="evidence-fields">
            <div>
              <dt>Choice</dt>
              <dd>{CHOICE_LABEL[ev.dentistDecision.choice]}</dd>
            </div>
            {ev.dentistDecision.decidedBy && (
              <div>
                <dt>Chosen by</dt>
                <dd>{DECIDED_BY_LABEL[ev.dentistDecision.decidedBy]}</dd>
              </div>
            )}
            {ev.dentistDecision.decidedAt && (
              <div>
                <dt>Chosen at</dt>
                <dd className="num">{formatDayTime(ev.dentistDecision.decidedAt)}</dd>
              </div>
            )}
            {ev.dentistDecision.sentAt && (
              <div>
                <dt>Message sent</dt>
                <dd className="num">{formatDayTime(ev.dentistDecision.sentAt)}</dd>
              </div>
            )}
          </dl>
          {ev.dentistDecision.subject !== null && (
            <blockquote className="evidence-message">
              <p className="evidence-subject">{ev.dentistDecision.subject}</p>
              {ev.dentistDecision.body !== null && (
                <p className="evidence-body">{ev.dentistDecision.body}</p>
              )}
            </blockquote>
          )}
          {ev.dentistDecision.hash !== null && (
            <p className="evidence-hash">
              Hash recorded when sent: <code className="mono">{ev.dentistDecision.hash}</code>
            </p>
          )}
        </section>
      )}
      {ev.followUp && (
        <section className="fact evidence-record" aria-labelledby={ids.call}>
          <h4 id={ids.call}>Recorded by the lab after a call</h4>
          <dl className="evidence-fields">
            <div>
              <dt>Recorded by</dt>
              <dd>{ev.followUp.recordedBy}</dd>
            </div>
            <div>
              <dt>Recorded at</dt>
              <dd className="num">{formatDayTime(ev.followUp.recordedAt)}</dd>
            </div>
          </dl>
          <p className="evidence-body">{ev.followUp.note}</p>
        </section>
      )}
      <p className="evidence-chain">
        {ev.chain.valid ? (
          <span className="chain ok">
            <Glyph name="check" />
            Chain verified
          </span>
        ) : (
          <span className="chain bad">
            <Glyph name="triangle" />
            Chain broken at event #{ev.chain.brokenAtSeq}
          </span>
        )}
      </p>
    </section>
  )
}
