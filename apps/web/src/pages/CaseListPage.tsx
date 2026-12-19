import { type Ref, useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import {
  type CaseListView,
  type CaseSummary,
  useAutoSent,
  useCases,
  usePolicies,
  useTogglePolicy,
} from '../api'
import { GuaranteeBadge } from '../decisions/GuaranteeBadge'
import {
  formatDateTime,
  formatMeasured,
  formatShortDateTime,
  formatStatus,
  formatThreshold,
  shortId,
} from '../format'
import { Glyph } from '../ui/Glyph'
import { LoadError } from '../ui/LoadError'
import { lastPage, pageRange } from '../ui/page-range'
import { Pagination } from '../ui/Pagination'
import { StatusStamp } from '../ui/StatusStamp'
import { ToleranceBar, ToleranceScale } from '../ui/ToleranceBar'
import { type ListReturnState, listReturnState } from './list-return'

type Tab = CaseListView | 'auto'

const TABS: readonly Tab[] = ['open', 'review', 'shipped', 'all', 'auto']

const EMPTY: Record<CaseListView, string> = {
  open: 'No open cases.',
  review: 'Nothing needs review.',
  shipped: 'No shipped cases yet.',
  all: 'No cases yet.',
}

/**
 * The tab and page in the URL (`?view=review&page=2`). A value the page does
 * not know falls back to the default: open cases, page 1.
 */
function readListUrl(params: URLSearchParams): { tab: Tab; page: number } {
  const view = params.get('view')
  const tab = TABS.find((t) => t === view) ?? 'open'
  const raw = params.get('page') ?? ''
  const page = /^[1-9]\d{0,8}$/.test(raw) ? Number(raw) : 1
  return { tab, page }
}

/** The URL for a tab and page, leaving out the defaults. */
function listUrl(tab: Tab, page: number): URLSearchParams {
  const params = new URLSearchParams()
  if (tab !== 'open') params.set('view', tab)
  if (page > 1) params.set('page', String(page))
  return params
}

export function CaseListPage() {
  const [params, setParams] = useSearchParams()
  const { tab, page } = readListUrl(params)
  // Case links carry where the list is, for the case page's way back.
  const here = listUrl(tab, page).toString()
  const linkState = listReturnState(here ? `?${here}` : '')
  // The Auto-sent tab still needs the review count, so it reads the first
  // page of open cases, the one the list opens on.
  const list = useCases(tab === 'auto' ? { view: 'open', page: 1 } : { view: tab, page })
  const { data, error, isPending, isFetching, isPlaceholderData, refetch } = list
  // The same number on every view, so the last one known stays in the tab's
  // label while a view with nothing cached loads.
  const [reviewTotal, setReviewTotal] = useState<number>()
  if (data && !isPlaceholderData && data.reviewTotal !== reviewTotal) {
    setReviewTotal(data.reviewTotal)
  }
  // A page past the end, as after the list shrank or in a typed URL.
  const pastEnd = data !== undefined && data.page > lastPage(data.total, data.pageSize)

  useEffect(() => {
    if (tab === 'auto' || !data || isPlaceholderData || !pastEnd) return
    setParams(listUrl(tab, lastPage(data.total, data.pageSize)), { replace: true })
  }, [tab, data, isPlaceholderData, pastEnd, setParams])

  // On a phone the tab row can scroll sideways; keep the selected tab in view.
  const tablist = useRef<HTMLDivElement>(null)
  useEffect(() => {
    tablist.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [tab, reviewTotal])

  // After a page change, the new rows take focus and their top is shown, so a
  // keyboard user is not left on a button that has just been disabled.
  const table = useRef<HTMLTableElement>(null)
  const goToPage = (next: number) => {
    setParams(listUrl(tab, next))
    const el = table.current
    if (!el) return
    el.focus({ preventScroll: true })
    if (el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' })
  }

  // Stable, since the Auto-sent tab's effect depends on it.
  const autoSentPage = useCallback(
    (next: number, replace: boolean) => setParams(listUrl('auto', next), { replace }),
    [setParams],
  )

  const tabs: { key: Tab; label: string }[] = [
    { key: 'open', label: 'Open' },
    {
      key: 'review',
      label: `Needs review${reviewTotal ? ` (${reviewTotal})` : ''}`,
    },
    { key: 'shipped', label: 'Shipped' },
    { key: 'all', label: 'All' },
    { key: 'auto', label: 'Auto-sent' },
  ]

  return (
    <main className="page">
      <div className="page-head">
        <h1>Lab cases</h1>
      </div>
      <div ref={tablist} className="tabs" role="tablist" aria-label="Case filter">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            className="tab"
            onClick={() => setParams(listUrl(t.key, 1))}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab !== 'auto' && (
        <>
          {(isPending || pastEnd) && (
            <p className="state" role="status">
              Loading cases…
            </p>
          )}
          {error && (
            <LoadError
              message={error.message}
              onRetry={() => void refetch()}
              retrying={isFetching}
            />
          )}
          {data && !pastEnd && (
            <>
              <CaseTable
                cases={data.items}
                label={pageRange('Cases', data)}
                tableRef={table}
                linkState={linkState}
                empty={EMPTY[tab]}
                shipped={tab === 'shipped'}
              />
              <Pagination
                noun="Cases"
                page={data.page}
                pageSize={data.pageSize}
                total={data.total}
                onPage={goToPage}
              />
            </>
          )}
        </>
      )}
      {tab === 'auto' && (
        <AutoSentTab
          page={page}
          linkState={linkState}
          onPage={autoSentPage}
        />
      )}
    </main>
  )
}

/** The guarantee in words only, for the neutral table. */
const GUARANTEE_WORDS: Record<CaseSummary['guaranteeStatus'], string> = {
  ELIGIBLE: 'Guaranteed',
  EXCLUDED: 'Excluded',
  PENDING_RX: 'Pending Rx',
  NOT_APPLICABLE: '—',
}

/**
 * The case register: one row per case, the whole row a link to the case.
 * `neutral` drops every verdict mark, for pages about a dentist rather than
 * a case: status and guarantee as words, the measurement as a number with
 * its unit, no ruler and no Doctor column.
 */
export function CaseTable({
  cases,
  label,
  tableRef,
  linkState,
  empty,
  shipped,
  neutral = false,
}: {
  cases: CaseSummary[]
  label: string
  tableRef: Ref<HTMLTableElement>
  linkState: ListReturnState
  empty: string
  /** Adds the date each case shipped. */
  shipped: boolean
  /** No verdict colour: words and numbers only. */
  neutral?: boolean
}) {
  if (cases.length === 0) return <p className="state">{empty}</p>
  if (neutral) {
    return (
      <>
        {cases.some((c) => c.synthetic) && <SyntheticNote />}
        <div className="table-scroll">
          <table
            ref={tableRef}
            tabIndex={-1}
            aria-label={label}
            className="cases register case-register case-register--neutral"
          >
            <thead>
              <tr>
                <th>Case</th>
                <th>Status</th>
                <th title="FDI tooth number">Tooth</th>
                <th>Guarantee</th>
                <th>Min clearance</th>
                <th className="col-opt">Threshold</th>
                <th className="when">Created</th>
              </tr>
            </thead>
            <tbody>
              {cases.map((c) => (
                <tr key={c.id} className="case-row">
                  <td className="case-id">
                    <Link to={`/lab/cases/${c.id}`} state={linkState} className="row-link">
                      {shortId(c.id)}
                    </Link>
                    {c.synthetic && <SyntheticMark />}
                  </td>
                  <td className="nowrap">
                    {formatStatus(c.status)}
                    {c.qcError && ' · QC error'}
                  </td>
                  <td className="tooth num" data-label="Tooth">
                    {c.toothFdi}
                  </td>
                  <td data-label="Guarantee">{GUARANTEE_WORDS[c.guaranteeStatus]}</td>
                  <td className="nowrap num" data-label="Min clearance">
                    {c.minClearanceMm === null ? (
                      <span className="muted">Not measured</span>
                    ) : (
                      <>
                        {formatMeasured(
                          c.minClearanceMm,
                          c.thresholdRangeMm?.min ?? c.thresholdMm,
                        )}
                        <span className="unit"> mm</span>
                      </>
                    )}
                  </td>
                  <td className={openRange(c) ? 'thr col-opt' : 'thr nowrap col-opt'}>
                    {formatThreshold(c.thresholdMm, c.thresholdRangeMm)}
                  </td>
                  <td className="when nowrap" data-label="Created">
                    <ShortTime iso={c.createdAt} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>
    )
  }
  return (
    <>
      {cases.some((c) => c.synthetic) && <SyntheticNote />}
      <div className="table-scroll">
        {/* Focused after a page change; not a tab stop. */}
        <table
          ref={tableRef}
          tabIndex={-1}
          aria-label={label}
          className="cases register case-register"
        >
          <thead>
            <tr>
              <th>Case</th>
              <th>Status</th>
              <th className="col-opt">Doctor</th>
              <th className="col-opt" title="FDI tooth number">
                Tooth
              </th>
              <th className="col-opt">Guarantee</th>
              <th className="col-reading">
                <div className="reading reading-head">
                  <span>Min clearance</span>
                  <ToleranceScale ticks={[0, 1, 2]} />
                </div>
              </th>
              <th className="col-opt">Threshold</th>
              {shipped && <th className="when">Shipped</th>}
              <th className="when col-opt">Created</th>
              <th className="when col-opt">Updated</th>
            </tr>
          </thead>
          <tbody>
            {cases.map((c) => (
              <tr key={c.id} className="case-row">
                <td className="case-id">
                  {/* Stretched over the whole row by CSS, so the row is one link. */}
                  <Link to={`/lab/cases/${c.id}`} state={linkState} className="row-link">
                    {shortId(c.id)}
                  </Link>
                  {c.synthetic && <SyntheticMark />}
                </td>
                <td>
                  <StatusStamp status={c.status} />
                  {c.qcError && (
                    <span className="qc-flagline error">
                      <Glyph name="triangle" />
                      QC error
                    </span>
                  )}
                </td>
                <td className="nowrap col-opt">{c.doctorName}</td>
                <td className="tooth num col-opt">{c.toothFdi}</td>
                <td className="col-opt">
                  <GuaranteeBadge
                    status={c.guaranteeStatus}
                    toothFdi={c.toothFdi}
                    compact
                  />
                </td>
                <td className="nowrap col-reading">
                  <Reading c={c} />
                </td>
                <td className={openRange(c) ? 'thr col-opt' : 'thr nowrap col-opt'}>
                  {formatThreshold(c.thresholdMm, c.thresholdRangeMm)}
                </td>
                {shipped && (
                  <td className="when nowrap">
                    {c.shippedAt ? (
                      <time dateTime={c.shippedAt}>{formatDateTime(c.shippedAt)}</time>
                    ) : (
                      '—'
                    )}
                  </td>
                )}
                <td className="when nowrap col-opt">
                  <ShortTime iso={c.createdAt} />
                </td>
                <td className="when nowrap col-opt">
                  <ShortTime iso={c.updatedAt} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

/** Said once above a table that lists generated history. */
function SyntheticNote() {
  return (
    <p className="synthetic-note">Rows marked Synthetic are generated history, not real cases.</p>
  )
}

/** A case from the generated history: a word, no colour. */
function SyntheticMark() {
  return <span className="synthetic-mark">Synthetic</span>
}

/** The range the material could still take, when it is still open. */
function openRange(c: CaseSummary) {
  const r = c.thresholdRangeMm
  return r && r.min !== r.max ? r : null
}

/** The measured minimum and where it sits against the required one. */
function Reading({ c }: { c: CaseSummary }) {
  const range = openRange(c)
  const required = range ? range.min : (c.thresholdRangeMm?.min ?? c.thresholdMm)
  const requiredText = formatThreshold(c.thresholdMm, c.thresholdRangeMm)
  const m = c.minClearanceMm
  return (
    <div className="reading">
      {m === null ? (
        <span className="val is-pending">
          {c.status === 'QC_RUNNING' ? 'Measuring…' : 'Not measured'}
        </span>
      ) : (
        <span className="val num">
          {formatMeasured(m, required)}
          <span className="unit"> mm</span>
        </span>
      )}
      <ToleranceBar
        measuredMm={m}
        requiredMm={required}
        requiredMaxMm={range ? range.max : null}
        label={
          m === null
            ? `Not measured yet; required ${requiredText}`
            : `${formatMeasured(m, required)} mm measured; required ${requiredText}`
        }
      />
    </div>
  )
}

/** A short timestamp for a cell; the full one shows on hover. */
function ShortTime({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={formatDateTime(iso)}>
      {formatShortDateTime(iso)}
    </time>
  )
}

function AutoSentTab({
  page,
  linkState,
  onPage,
}: {
  page: number
  linkState: ListReturnState
  onPage: (page: number, replace: boolean) => void
}) {
  const autoSent = useAutoSent(page)
  const data = autoSent.data
  const pastEnd =
    data !== undefined &&
    !autoSent.isPlaceholderData &&
    data.page > lastPage(data.total, data.pageSize)
  useEffect(() => {
    if (pastEnd && data) onPage(lastPage(data.total, data.pageSize), true)
  }, [pastEnd, data, onPage])
  const table = useRef<HTMLTableElement>(null)
  const goToPage = (next: number) => {
    onPage(next, false)
    const el = table.current
    if (!el) return
    el.focus({ preventScroll: true })
    if (el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' })
  }
  return (
    <>
      {(autoSent.isPending || pastEnd) && (
        <p className="state" role="status">
          Loading…
        </p>
      )}
      {autoSent.error && (
        <p className="state error" role="alert">
          {autoSent.error.message}
        </p>
      )}
      {data && !pastEnd && data.items.length === 0 && (
        <p className="state">No requests have been sent automatically yet.</p>
      )}
      {data && !pastEnd && data.items.length > 0 && (
        <>
          {data.items.some((a) => a.synthetic) && <SyntheticNote />}
          <div className="table-scroll">
            {/* Focused after a page change; not a tab stop. */}
            <table
              ref={table}
              tabIndex={-1}
              aria-label={pageRange('Requests', data)}
              className="cases register auto-register"
            >
              <thead>
                <tr>
                  <th>Case</th>
                  <th>Doctor</th>
                  <th title="FDI tooth number">Tooth</th>
                  <th>Policy</th>
                  <th className="when">Sent</th>
                  <th>Outcome</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((a) => (
                  // A rescanned case can be sent automatically twice.
                  <tr key={`${a.caseId}-${a.sentAt}`} className="case-row">
                    <td className="case-id">
                      {/* Stretched over the whole row by CSS, so the row is one link. */}
                      <Link to={`/lab/cases/${a.caseId}`} state={linkState} className="row-link">
                        {shortId(a.caseId)}
                      </Link>
                      {a.synthetic && <SyntheticMark />}
                    </td>
                    <td className="nowrap" data-label="Doctor">
                      {a.doctorName}
                    </td>
                    <td className="tooth num" data-label="Tooth">
                      {a.toothFdi}
                    </td>
                    <td className="num" data-label="Policy">
                      {a.policyNumber === null ? '—' : `#${a.policyNumber}`}
                    </td>
                    <td className="when nowrap" data-label="Sent">
                      <ShortTime iso={a.sentAt} />
                    </td>
                    <td className="outcome" data-label="Outcome">
                      {a.choice ? formatStatus(a.choice) : formatStatus(a.status)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            noun="Requests"
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            onPage={goToPage}
          />
        </>
      )}
      <PoliciesList />
    </>
  )
}

/** Kill switch: a disabled policy sends its cases to technician review. */
function PoliciesList() {
  const policies = usePolicies()
  const toggle = useTogglePolicy()
  return (
    <section className="policies-block" aria-labelledby="policies-h">
      <div className="sec-h">
        <h2 id="policies-h">Auto-send policies</h2>
      </div>
      {policies.error && (
        <p className="state error" role="alert">
          {policies.error.message}
        </p>
      )}
      <ul className="policies">
        {policies.data?.map((p) => (
          <li key={p.id}>
            <label>
              <input
                type="checkbox"
                role="switch"
                checked={p.enabled}
                disabled={toggle.isPending}
                onChange={(e) =>
                  toggle.mutate({ id: p.id, enabled: e.target.checked })
                }
              />
              <span>
                <strong className="num">#{p.number}</strong> {p.name}
              </span>
            </label>
            <span className="muted">
              approved by {p.approvedBy} ·{' '}
              {p.enabled ? 'on' : 'off, cases go to review'}
            </span>
          </li>
        ))}
      </ul>
      {toggle.error && (
        <p className="state error" role="alert">
          {toggle.error.message}
        </p>
      )}
    </section>
  )
}
