import { type FormEvent, useId, useState } from 'react'
import { type CaseDetail, ConflictError, TECHNICIAN, useShipCase } from '../api'
import { formatDayTime } from '../format'
import { NAME_MAX_LENGTH } from '../text-limits'
import { Glyph } from '../ui/Glyph'
import { LogRemakeForm } from './LogRemakeForm'

/** Statuses a case can be marked shipped from. */
const SHIPPABLE: CaseDetail['status'][] = ['QC_PASSED', 'READY_FOR_DESIGN']

/**
 * Shipping on the case page: "Mark shipped" for a case that passed or is
 * ready for design, and once shipped, "Log remake" for a dentist's remake.
 */
export function ShippingPanel({ c }: { c: CaseDetail }) {
  const headingId = useId()
  if (!SHIPPABLE.includes(c.status) && c.status !== 'SHIPPED') return null
  return (
    <section className="shipping" aria-labelledby={headingId}>
      <div className="sec-h">
        <h2 id={headingId}>Shipping</h2>
        {c.shippedAt && (
          <span className="meta">Shipped at {formatDayTime(c.shippedAt)}</span>
        )}
      </div>
      {c.status === 'SHIPPED' ? <LogRemake c={c} /> : <MarkShipped c={c} />}
    </section>
  )
}

function MarkShipped({ c }: { c: CaseDetail }) {
  const byId = useId()
  const noteId = useId()
  const ship = useShipCase(c.id)
  const [shippedBy, setShippedBy] = useState(TECHNICIAN)
  const pendingRx = c.guaranteeStatus === 'PENDING_RX'
  const ready = shippedBy.trim() !== ''

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (ready) ship.mutate(shippedBy.trim())
  }

  return (
    <form className="remake-form" onSubmit={submit}>
      {pendingRx && (
        <p className="ship-note" id={noteId}>
          <Glyph name="pending" />
          The Rx still has open questions, so the clearance guarantee is not settled.
          The case can still ship.
        </p>
      )}
      <label htmlFor={byId}>Shipped by</label>
      <input
        id={byId}
        type="text"
        required
        maxLength={NAME_MAX_LENGTH}
        value={shippedBy}
        onChange={(e) => setShippedBy(e.target.value)}
      />
      {ship.error && !(ship.error instanceof ConflictError) && (
        <p className="draft-source error" role="alert">
          {ship.error.message}
        </p>
      )}
      <div className="actions">
        <button
          type="submit"
          className="btn"
          disabled={!ready || ship.isPending}
          aria-describedby={pendingRx ? noteId : undefined}
        >
          {ship.isPending ? 'Marking…' : 'Mark shipped'}
        </button>
      </div>
    </form>
  )
}

function LogRemake({ c }: { c: CaseDetail }) {
  const [open, setOpen] = useState(false)
  if (open) {
    return (
      <LogRemakeForm caseId={c.id} shippedAt={c.shippedAt} onCancel={() => setOpen(false)} />
    )
  }
  return (
    <div className="actions">
      <button type="button" className="btn" onClick={() => setOpen(true)}>
        Log remake
      </button>
    </div>
  )
}
