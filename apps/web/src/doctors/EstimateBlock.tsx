import type { Estimate } from '../api'
import { formatUsd } from './labels'

/**
 * A $ figure that is an estimate: the word "Estimate", the figure, the
 * formula and every input with where it comes from. A guarantee-cost block
 * also lists what it counts and what it leaves out.
 */
export function EstimateBlock({
  title,
  estimate,
  included,
  excluded,
}: {
  title: string
  estimate: Estimate
  included?: string[]
  excluded?: string[]
}) {
  return (
    <section className="estimate" data-testid="estimate" aria-label={title}>
      <div className="estimate-head">
        <h3>{title}</h3>
        <span className="doctor-tag">{estimate.label}</span>
      </div>
      <p className="estimate-usd num">
        {formatUsd(estimate.usd)}
        <span className="unit"> USD</span>
      </p>
      <p className="estimate-formula">= {estimate.formula}</p>
      <dl className="estimate-inputs">
        {estimate.inputs.map((i) => (
          <div key={i.name}>
            <dt>{i.name}</dt>
            <dd>
              <span className="num">{i.value}</span>
              <span className="estimate-source"> · {i.source}</span>
            </dd>
          </div>
        ))}
      </dl>
      {included && (
        <div className="estimate-scope">
          <div>
            <h4>Included</h4>
            <ul>
              {included.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </div>
          {excluded && (
            <div>
              <h4>Not included</h4>
              <ul>
                {excluded.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
