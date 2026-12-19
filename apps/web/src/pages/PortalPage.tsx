import { useEffect, useRef, useState } from 'react'
import { useCases, useScenarios, useSimulateIntake, useSimulateRescan } from '../api'
import { formatDateTime, shortId } from '../format'
import { StatusStamp } from '../ui/StatusStamp'

/** Stands in for the dentist's scanner portal. */
export function PortalPage() {
  const scenarios = useScenarios()
  // The newest 100 cases, the most one request gives; a case put on hold
  // before those is not offered for a rescan here.
  const cases = useCases({ view: 'all', page: 1, pageSize: 100 })
  const simulate = useSimulateIntake()
  const rescan = useSimulateRescan()
  // Mutation state updates a tick late, so a fast double click needs its own guard.
  const inFlight = useRef(new Set<string>())
  const once = (key: string, run: (done: { onSettled: () => void }) => void) => {
    if (inFlight.current.has(key)) return
    inFlight.current.add(key)
    run({ onSettled: () => inFlight.current.delete(key) })
  }
  const onHold = cases.data?.items.filter((c) => c.status === 'ON_HOLD') ?? []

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
  const heldIds = cases.data?.items
    .filter((c) => c.status === 'ON_HOLD')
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
      <div className="page-head">
        <div>
          <h1>Scanner portal simulator</h1>
          <p>Pretend to be a dentist who just finished a scan.</p>
        </div>
      </div>
      {scenarios.isPending && (
        <p className="state" role="status">
          Loading scenarios…
        </p>
      )}
      {scenarios.error && (
        <p className="state error" role="alert">
          {scenarios.error.message}
        </p>
      )}
      {scenarios.data && (
        <div className="table-scroll portal-list">
          <table className="register">
            <thead>
              <tr>
                <th>Scenario</th>
                <th>Doctor</th>
                <th>
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {scenarios.data.map((s) => (
                <tr key={s.key}>
                  <td className="scenario">{s.label}</td>
                  <td className="nowrap">{s.doctorName}</td>
                  <td>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => once(`scan:${s.key}`, (cb) => simulate.mutate(s.key, cb))}
                      disabled={simulate.isPending}
                    >
                      {simulate.isPending && simulate.variables === s.key
                        ? 'Submitting…'
                        : 'Dentist finished scan'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {simulate.error && (
            <p className="state error portal-status" role="alert">
              {simulate.error.message}
            </p>
          )}
          {simulate.isSuccess && (
            <p className="muted portal-status" role="status">
              Scan submitted. It will appear in the lab case list.
            </p>
          )}
        </div>
      )}

      <section aria-labelledby="hold-h">
        <div className="sec-h">
          <h2 id="hold-h">Cases on hold</h2>
        </div>
        {cases.error && (
          <p className="state error" role="alert">
            {cases.error.message}
          </p>
        )}
        {onHold.length === 0 && <p className="state">No cases are on hold.</p>}
        <ul className="hold-list">
          {onHold.map((c) => (
            <li key={c.id}>
              <StatusStamp status={c.status} />
              <span className="hold-what">
                <span className="mono">{shortId(c.id)}</span> · Tooth {c.toothFdi} ·{' '}
                {c.doctorName} · created {formatDateTime(c.createdAt)}
              </span>
              <button
                type="button"
                className="btn"
                onClick={() => void submitRescan(c.id)}
                disabled={submitting.has(c.id)}
              >
                {submitting.has(c.id) ? 'Submitting…' : 'Submit rescan'}
              </button>
            </li>
          ))}
        </ul>
        {rescanErrors.map((r) => (
          <p key={r.id} className="state error" role="alert">
            Case {shortId(r.id)}: {r.message}
          </p>
        ))}
      </section>
    </main>
  )
}
