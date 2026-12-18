import { useEffect, useRef, useState } from 'react'
import { useCases, useScenarios, useSimulateIntake, useSimulateRescan } from '../api'
import { formatDateTime, formatStatus, shortId } from '../format'

/** Stands in for the dentist's scanner portal. */
export function PortalPage() {
  const scenarios = useScenarios()
  const cases = useCases()
  const simulate = useSimulateIntake()
  const rescan = useSimulateRescan()
  // Mutation state updates a tick late, so a fast double click needs its own guard.
  const inFlight = useRef(new Set<string>())
  const once = (key: string, run: (done: { onSettled: () => void }) => void) => {
    if (inFlight.current.has(key)) return
    inFlight.current.add(key)
    run({ onSettled: () => inFlight.current.delete(key) })
  }
  const onHold = cases.data?.filter((c) => c.status === 'ON_HOLD') ?? []

  // A rescan stays "submitting" until the refreshed list no longer holds the
  // row, not just until the request settles. Tracked per row.
  const rescanning = useRef(new Set<string>())
  const [submitting, setSubmitting] = useState<ReadonlySet<string>>(new Set())
  const [rescanErrors, setRescanErrors] = useState<{ id: string; message: string }[]>([])
  const sync = () => setSubmitting(new Set(rescanning.current))
  const submitRescan = async (id: string) => {
    if (rescanning.current.has(id)) return
    rescanning.current.add(id)
    setRescanErrors((prev) => prev.filter((r) => r.id !== id))
    sync()
    try {
      await rescan.mutateAsync(id)
    } catch (e) {
      rescanning.current.delete(id)
      setRescanErrors((prev) => [
        ...prev.filter((r) => r.id !== id),
        {
          id,
          message: e instanceof Error ? e.message : 'Submitting the rescan failed.',
        },
      ])
      sync()
    }
  }
  const heldIds = cases.data
    ?.filter((c) => c.status === 'ON_HOLD')
    .map((c) => c.id)
    .join(',')
  // If the list cannot be refreshed, don't leave rescan buttons stuck.
  const listFailed = cases.isError
  useEffect(() => {
    if (!listFailed || rescanning.current.size === 0) return
    rescanning.current.clear()
    sync()
  }, [listFailed])
  useEffect(() => {
    if (heldIds === undefined) return
    const held = new Set(heldIds.split(','))
    let changed = false
    for (const id of rescanning.current) {
      if (!held.has(id)) {
        rescanning.current.delete(id)
        changed = true
      }
    }
    if (changed) sync()
  }, [heldIds])

  return (
    <main className="page">
      <h1>Scanner portal simulator</h1>
      <p className="muted">Pretend to be a dentist who just finished a scan.</p>
      {scenarios.isPending && <p className="muted">Loading scenarios…</p>}
      {scenarios.error && <p className="error">{scenarios.error.message}</p>}
      <div className="scenario-grid">
        {scenarios.data?.map((s) => (
          <article key={s.key} className="scenario-card">
            <h2>{s.label}</h2>
            <p className="muted">{s.doctorName}</p>
            <button
              type="button"
              onClick={() => once(`scan:${s.key}`, (cb) => simulate.mutate(s.key, cb))}
              disabled={simulate.isPending}
            >
              {simulate.isPending && simulate.variables === s.key
                ? 'Submitting…'
                : 'Dentist finished scan'}
            </button>
          </article>
        ))}
      </div>
      {simulate.error && <p className="error">{simulate.error.message}</p>}
      {simulate.isSuccess && (
        <p className="muted">Scan submitted. It will appear in the lab case list.</p>
      )}

      <h2>Cases on hold</h2>
      {cases.error && <p className="error">{cases.error.message}</p>}
      {onHold.length === 0 && <p className="muted">No cases are on hold.</p>}
      <ul className="hold-list">
        {onHold.map((c) => (
          <li key={c.id}>
            {shortId(c.id)} · Tooth {c.toothFdi} · {c.doctorName} · created{' '}
            {formatDateTime(c.createdAt)} ·{' '}
            <span className={`status status-${c.status}`}>
              {formatStatus(c.status)}
            </span>{' '}
            <button
              type="button"
              onClick={() => void submitRescan(c.id)}
              disabled={submitting.has(c.id)}
            >
              {submitting.has(c.id) ? 'Submitting…' : 'Submit rescan'}
            </button>
          </li>
        ))}
      </ul>
      {rescanErrors.map((r) => (
        <p key={r.id} className="error">
          Case {shortId(r.id)}: {r.message}
        </p>
      ))}
    </main>
  )
}
