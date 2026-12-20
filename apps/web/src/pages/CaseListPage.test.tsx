import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router'
import { beforeEach, describe, expect, it } from 'vitest'
import type { CaseSummary } from '../api'
import { formatDateTime } from '../format'

const base: CaseSummary = {
  id: 'abcdef12-0000-4000-8000-000000000001',
  status: 'READY_FOR_DESIGN',
  toothFdi: 36,
  doctorName: 'Dr Lee',
  doctorId: '00000000-0000-4000-8000-00000000d001',
  guaranteeStatus: 'ELIGIBLE',
  minClearanceMm: 0.8,
  thresholdMm: 0.5,
  qcError: null,
  approvalMode: null,
  createdAt: '2026-03-04T09:15:00.000Z',
  updatedAt: '2026-03-04T09:20:00.000Z',
  shippedAt: null,
  thresholdRangeMm: null,
  synthetic: false,
}

const cases: CaseSummary[] = [
  base,
  {
    ...base,
    id: '12345678-0000-4000-8000-000000000002',
    guaranteeStatus: 'PENDING_RX',
    createdAt: '2026-03-05T10:00:00.000Z',
  },
  {
    ...base,
    id: '9999aaaa-0000-4000-8000-000000000003',
    status: 'QC_RUNNING',
    guaranteeStatus: 'NOT_APPLICABLE',
    minClearanceMm: null,
  },
  {
    ...base,
    id: 'bbbbcccc-0000-4000-8000-000000000004',
    guaranteeStatus: 'EXCLUDED',
  },
  {
    ...base,
    id: 'ddddeeee-0000-4000-8000-000000000005',
    status: 'RX_REVIEW',
    guaranteeStatus: 'NOT_APPLICABLE',
    minClearanceMm: 1.2,
    thresholdMm: 1,
    thresholdRangeMm: { min: 1, max: 1.5 },
  },
  {
    ...base,
    id: 'eeeeffff-0000-4000-8000-000000000006',
    status: 'QC_FLAGGED',
    guaranteeStatus: 'NOT_APPLICABLE',
    minClearanceMm: 0.996,
    thresholdMm: 1,
  },
]

type AutoSent = {
  caseId: string
  toothFdi: number
  doctorName: string
  policyNumber: number | null
  sentAt: string
  status: string
  choice: string | null
  synthetic: boolean
}

/**
 * The API at the fetch boundary: each view's cases (and the auto-sent
 * requests), newest first, sliced into the requested page as the API does.
 * Each case-list request is recorded, and `hold` keeps list answers waiting
 * until released.
 */
const net = {
  status: 200,
  open: cases,
  all: cases,
  shipped: [] as CaseSummary[],
  review: [cases[4]],
  auto: [] as AutoSent[],
  requests: [] as URLSearchParams[],
  autoRequests: [] as URLSearchParams[],
  hold: null as Promise<void> | null,
}

const VIEWS = ['open', 'all', 'shipped', 'review'] as const

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

globalThis.fetch = (async (input: Request) => {
  const url = new URL(input.url)
  if (url.pathname === '/api/policies') return json([])
  const q = url.searchParams
  const page = Number(q.get('page') ?? 1)
  const pageSize = Number(q.get('pageSize') ?? 20)
  if (url.pathname === '/api/decisions/auto-sent') {
    net.autoRequests.push(q)
    return json({
      items: net.auto.slice((page - 1) * pageSize, page * pageSize),
      total: net.auto.length,
      page,
      pageSize,
    })
  }
  net.requests.push(q)
  if (net.hold) await net.hold
  if (net.status !== 200) return json({}, net.status)
  const list = net[VIEWS.find((v) => v === q.get('view')) ?? 'open']
  return json({
    items: list.slice((page - 1) * pageSize, page * pageSize),
    total: list.length,
    page,
    pageSize,
    reviewTotal: net.review.length,
  })
}) as typeof fetch

beforeEach(() => {
  net.status = 200
  net.open = cases
  net.all = cases
  net.shipped = []
  net.review = [cases[4]]
  net.auto = []
  net.requests = []
  net.autoRequests = []
  net.hold = null
})

const { CaseListPage } = await import('./CaseListPage')
const { listReturnPath } = await import('./list-return')

async function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CaseListPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  await screen.findByText('abcdef12')
}

const rowOf = (id: string) => screen.getByText(id).closest('tr') as HTMLElement

describe('CaseListPage rows', () => {
  it('shows the short id and links to the case', async () => {
    await renderPage()
    const link = screen.getByRole('link', { name: 'abcdef12' })
    expect(link.getAttribute('href')).toBe(`/lab/cases/${base.id}`)
  })

  it('has every column, with short headers', async () => {
    await renderPage()
    const table = screen.getAllByRole('table')[0]
    // Accessible names, in order: the clearance header also carries a
    // visual-only 0 to 2 mm scale for the rulers below it.
    const headers = within(table).getAllByRole('columnheader')
    const names = [
      'Case',
      'Status',
      'Doctor',
      'Tooth',
      'Guarantee',
      'Min clearance',
      'Threshold',
      'Created',
      'Updated',
    ]
    expect(headers).toHaveLength(names.length)
    names.forEach((name, i) => {
      expect(within(table).getByRole('columnheader', { name })).toBe(headers[i])
    })
    expect(
      within(table).getByRole('columnheader', { name: 'Tooth' }).title,
    ).toBe('FDI tooth number')
  })

  it('shows created and updated as a short date on one line, the full date on hover', async () => {
    await renderPage()
    const cells = within(rowOf('abcdef12')).getAllByRole('cell')
    for (const [cell, iso] of [
      [cells[7], base.createdAt],
      [cells[8], base.updatedAt],
    ] as const) {
      expect(cell.textContent).toMatch(/^\d{2}\/\d{2}, \d{2}:\d{2}$/)
      expect(cell.classList.contains('nowrap')).toBe(true)
      const time = cell.querySelector('time')
      expect(time?.getAttribute('datetime')).toBe(iso)
      expect(time?.title).toBe(formatDateTime(iso))
    }
  })

  it('scrolls the table sideways and keeps doctor names whole', async () => {
    await renderPage()
    const table = screen.getAllByRole('table')[0]
    expect(table.parentElement?.classList.contains('table-scroll')).toBe(true)
    const doctor = within(rowOf('abcdef12')).getByText('Dr Lee')
    expect(doctor.classList.contains('nowrap')).toBe(true)
    const badge = within(rowOf('abcdef12')).getByText('FirstFit Guaranteed')
    expect(badge.classList.contains('badge')).toBe(true)
  })

  it('keeps millimetre values on one line', async () => {
    await renderPage()
    const cells = within(rowOf('abcdef12')).getAllByRole('cell')
    for (const cell of [cells[5], cells[6]]) {
      expect(cell.textContent).toMatch(/ mm$/)
      expect(cell.classList.contains('nowrap')).toBe(true)
    }
  })

  it('gives each row its own link', async () => {
    await renderPage()
    const hrefs = screen
      .getAllByRole('link')
      .map((a) => a.getAttribute('href'))
    expect(new Set(hrefs).size).toBe(cases.length)
  })

  it('shows the guarantee in the column for each state', async () => {
    await renderPage()
    expect(within(rowOf('abcdef12')).getByText('FirstFit Guaranteed')).toBeTruthy()
    expect(within(rowOf('12345678')).getByText('Pending Rx')).toBeTruthy()
    expect(within(rowOf('9999aaaa')).getAllByRole('cell')[4].textContent).toBe('—')
    expect(
      within(rowOf('bbbbcccc')).getByText('Excluded'),
    ).toBeTruthy()
  })

  it('shows the range, not the default, while the material is unresolved', async () => {
    await renderPage()
    const cells = within(rowOf('ddddeeee')).getAllByRole('cell')
    expect(cells[6].textContent).toBe('1.00 to 1.50 mm, depends on material')
    expect(
      within(cells[5]).getByRole('img').getAttribute('aria-label'),
    ).toBe('1.20 mm measured; required 1.00 to 1.50 mm, depends on material')
  })

  it('shows a clearance just under the minimum as under it', async () => {
    await renderPage()
    const cell = within(rowOf('eeeeffff')).getAllByRole('cell')[5]
    expect(cell.textContent).toBe('0.996 mm')
    expect(within(cell).getByRole('img').getAttribute('aria-label')).toBe(
      '0.996 mm measured; required 1.00 mm',
    )
  })

  it('shows a passing clearance with two decimals', async () => {
    await renderPage()
    const cell = within(rowOf('abcdef12')).getAllByRole('cell')[5]
    expect(cell.textContent).toBe('0.80 mm')
    expect(within(cell).getByRole('img').getAttribute('aria-label')).toBe(
      '0.80 mm measured; required 0.50 mm',
    )
  })

  it('marks each status with its word and a shape', async () => {
    await renderPage()
    const stamp = within(rowOf('9999aaaa')).getByText('QC running')
    expect(stamp.classList.contains('stamp')).toBe(true)
    expect(stamp.querySelector('svg.glyph')).toBeTruthy()
  })
})

describe('CaseListPage when the list fails to load', () => {
  it('says so and offers to try again', async () => {
    net.status = 500
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <CaseListPage />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Loading cases failed',
    )
    net.status = 200
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('abcdef12')).toBeTruthy()
  })
})

/** `n` cases, newest first, with ids whose short form is `case0001` and up. */
function manyCases(n: number, from = 1): CaseSummary[] {
  return Array.from({ length: n }, (_, i) => ({
    ...base,
    id: `case${String(from + i).padStart(4, '0')}-0000-4000-8000-000000000000`,
  }))
}

/** Where the router is, and the browser's back button. */
function Location() {
  const location = useLocation()
  const navigate = useNavigate()
  return (
    <>
      <output aria-label="Location">{location.pathname + location.search}</output>
      <button type="button" onClick={() => void navigate(-1)}>
        Browser back
      </button>
    </>
  )
}

/** The case page's way back to the list, without the report around it. */
function CaseStub() {
  const { state } = useLocation()
  return (
    <>
      <h1>Case report</h1>
      <Link to={listReturnPath(state)}>All cases</Link>
    </>
  )
}

function renderAt(url: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/lab/cases" element={<CaseListPage />} />
          <Route path="/lab/cases/:id" element={<CaseStub />} />
        </Routes>
        <Location />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const location = () => screen.getByRole('status', { name: 'Location' }).textContent
const pager = () => screen.getByRole('navigation', { name: 'Pagination' })
const nextButton = () =>
  within(pager()).getByRole('button', { name: 'Next' }) as HTMLButtonElement
const previousButton = () =>
  within(pager()).getByRole('button', { name: 'Previous' }) as HTMLButtonElement
const lastRequest = () => net.requests.at(-1)
const reviewTab = () => screen.getByRole('tab', { name: /^Needs review/ })

describe('CaseListPage pages', () => {
  beforeEach(() => {
    net.open = manyCases(45)
    net.all = manyCases(45)
  })

  it('asks for the first page of open cases on first load', async () => {
    renderAt('/lab/cases')
    await screen.findByText('case0001')

    expect(net.requests).toHaveLength(1)
    expect(Object.fromEntries(net.requests[0])).toEqual({
      view: 'open',
      page: '1',
      pageSize: '20',
    })
    expect(screen.queryByText('case0021')).toBeNull()
    expect(within(pager()).getByText('Page 1 of 3')).toBeTruthy()
    expect(within(pager()).getByText('Cases 1–20 of 45')).toBeTruthy()
    expect(previousButton().disabled).toBe(true)
    expect(nextButton().disabled).toBe(false)
  })

  it('shows the next page from Next, in the URL too', async () => {
    renderAt('/lab/cases')
    await screen.findByText('case0001')

    fireEvent.click(nextButton())

    expect(await screen.findByText('case0021')).toBeTruthy()
    expect(screen.queryByText('case0001')).toBeNull()
    expect(lastRequest()?.get('page')).toBe('2')
    expect(location()).toBe('/lab/cases?page=2')
    expect(within(pager()).getByText('Page 2 of 3')).toBeTruthy()
    expect(within(pager()).getByText('Cases 21–40 of 45')).toBeTruthy()
    expect(previousButton().disabled).toBe(false)
  })

  it('keeps the current rows on screen while the next page loads', async () => {
    renderAt('/lab/cases')
    await screen.findByText('case0001')
    let release = () => {}
    net.hold = new Promise((resolve) => (release = resolve))

    fireEvent.click(nextButton())

    await waitFor(() => expect(lastRequest()?.get('page')).toBe('2'))
    expect(screen.getByText('case0001')).toBeTruthy()
    expect(screen.queryByText('Loading cases…')).toBeNull()
    release()
    expect(await screen.findByText('case0021')).toBeTruthy()
  })

  it('moves focus to the new rows, also on the last page where Next is off', async () => {
    renderAt('/lab/cases?page=2')
    await screen.findByText('case0021')
    nextButton().focus()

    fireEvent.click(nextButton())

    expect(await screen.findByText('case0041')).toBeTruthy()
    expect(within(pager()).getByText('Cases 41–45 of 45')).toBeTruthy()
    expect(nextButton().disabled).toBe(true)
    expect(document.activeElement).toBe(
      screen.getByRole('table', { name: 'Cases 41–45 of 45' }),
    )

    fireEvent.click(previousButton())

    expect(await screen.findByText('case0021')).toBeTruthy()
    expect(document.activeElement).toBe(
      screen.getByRole('table', { name: 'Cases 21–40 of 45' }),
    )
  })

  it('has no page control when every case fits on one page', async () => {
    net.open = manyCases(20)
    renderAt('/lab/cases')
    await screen.findByText('case0020')

    expect(screen.queryByRole('navigation', { name: 'Pagination' })).toBeNull()
  })

  it('starts on the tab and page the URL names', async () => {
    net.review = manyCases(25, 101)
    renderAt('/lab/cases?view=review&page=2')

    expect(await screen.findByText('case0121')).toBeTruthy()
    expect(Object.fromEntries(net.requests[0])).toEqual({
      view: 'review',
      page: '2',
      pageSize: '20',
    })
    expect(reviewTab().getAttribute('aria-selected')).toBe('true')
    expect(within(pager()).getByText('Page 2 of 2')).toBeTruthy()
  })

  it('goes back to page 1 when another tab is chosen', async () => {
    net.review = manyCases(25, 101)
    renderAt('/lab/cases?page=2')
    await screen.findByText('case0021')

    fireEvent.click(reviewTab())

    expect(await screen.findByText('case0101')).toBeTruthy()
    expect(location()).toBe('/lab/cases?view=review')
    expect(lastRequest()?.get('view')).toBe('review')
    expect(lastRequest()?.get('page')).toBe('1')

    fireEvent.click(screen.getByRole('tab', { name: 'Open' }))

    expect(await screen.findByText('case0001')).toBeTruthy()
    expect(location()).toBe('/lab/cases')
  })

  it('keeps the Auto-sent tab in the URL, from its first page', async () => {
    renderAt('/lab/cases?page=2')
    await screen.findByText('case0021')

    fireEvent.click(screen.getByRole('tab', { name: 'Auto-sent' }))

    expect(
      await screen.findByText('No requests have been sent automatically yet.'),
    ).toBeTruthy()
    expect(location()).toBe('/lab/cases?view=auto')
    expect(screen.queryByRole('navigation', { name: 'Pagination' })).toBeNull()
  })

  it('replaces a page past the end with the last page', async () => {
    renderAt('/lab/cases?page=9')

    expect(await screen.findByText('case0041')).toBeTruthy()
    expect(location()).toBe('/lab/cases?page=3')
    expect(within(pager()).getByText('Page 3 of 3')).toBeTruthy()
    // Replaced, not added: back leaves the list instead of returning to page 9.
    expect(net.requests.map((q) => q.get('page'))).toEqual(['9', '3'])
  })

  it('drops the page when the view it names has emptied', async () => {
    net.review = []
    renderAt('/lab/cases?view=review&page=2')

    expect(await screen.findByText('Nothing needs review.')).toBeTruthy()
    expect(location()).toBe('/lab/cases?view=review')
  })

  it('falls back to the first page of open cases for a page or view it does not know', async () => {
    renderAt('/lab/cases?view=everything&page=two')

    expect(await screen.findByText('case0001')).toBeTruthy()
    expect(Object.fromEntries(net.requests[0])).toEqual({
      view: 'open',
      page: '1',
      pageSize: '20',
    })
    expect(screen.getByRole('tab', { name: 'Open' }).getAttribute('aria-selected')).toBe(
      'true',
    )
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('returns to the same tab and page with the back button after opening a case', async () => {
    net.review = manyCases(25, 101)
    renderAt('/lab/cases?view=review&page=2')
    await screen.findByText('case0121')

    fireEvent.click(screen.getByRole('link', { name: 'case0121' }))
    expect(await screen.findByRole('heading', { name: 'Case report' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Browser back' }))

    expect(await screen.findByText('case0121')).toBeTruthy()
    expect(location()).toBe('/lab/cases?view=review&page=2')
    expect(reviewTab().getAttribute('aria-selected')).toBe('true')
  })

  it("returns to the same tab and page from the case page's All cases link", async () => {
    net.review = manyCases(25, 101)
    renderAt('/lab/cases?view=review&page=2')
    await screen.findByText('case0121')

    fireEvent.click(screen.getByRole('link', { name: 'case0121' }))
    fireEvent.click(await screen.findByRole('link', { name: 'All cases' }))

    expect(await screen.findByText('case0121')).toBeTruthy()
    expect(location()).toBe('/lab/cases?view=review&page=2')
  })

  it('keeps the review count in its tab while another tab first loads', async () => {
    net.review = manyCases(3, 101)
    renderAt('/lab/cases')
    await screen.findByText('case0001')
    let release = () => {}
    net.hold = new Promise((resolve) => (release = resolve))

    fireEvent.click(reviewTab())

    await waitFor(() => expect(lastRequest()?.get('view')).toBe('review'))
    expect(screen.getByText('Loading cases…')).toBeTruthy()
    expect(reviewTab().textContent).toBe('Needs review (3)')
    release()
    expect(await screen.findByText('case0101')).toBeTruthy()
    expect(reviewTab().textContent).toBe('Needs review (3)')
  })

  it("counts the cases needing review from the API's total on every tab and page", async () => {
    // None of them is on the first page of every case.
    net.review = manyCases(3, 101)
    renderAt('/lab/cases')
    await screen.findByText('case0001')
    expect(reviewTab().textContent).toBe('Needs review (3)')

    fireEvent.click(nextButton())
    await screen.findByText('case0021')
    expect(reviewTab().textContent).toBe('Needs review (3)')

    fireEvent.click(screen.getByRole('tab', { name: 'Auto-sent' }))
    await screen.findByText('No requests have been sent automatically yet.')
    expect(reviewTab().textContent).toBe('Needs review (3)')
  })
})

/** Shipped cases, newest shipped first, one day apart from 1 Dec 2026. */
function shippedCases(n: number, from = 501): CaseSummary[] {
  return manyCases(n, from).map((c, i) => ({
    ...c,
    status: 'SHIPPED',
    shippedAt: new Date(Date.UTC(2026, 11, 1) - i * 86_400_000).toISOString(),
  }))
}

function autoSent(n: number): AutoSent[] {
  return Array.from({ length: n }, (_, i) => ({
    caseId: `auto${String(i + 1).padStart(4, '0')}-0000-4000-8000-000000000000`,
    toothFdi: 36,
    doctorName: 'Dr. A. Lee',
    policyNumber: 3,
    sentAt: new Date(Date.UTC(2026, 11, 1) - i * 60_000).toISOString(),
    status: 'SENT',
    choice: null,
    synthetic: false,
  }))
}

describe('CaseListPage tabs', () => {
  const tab = (name: string | RegExp) => screen.getByRole('tab', { name })

  it('opens on the Open tab with no view in the URL', async () => {
    net.open = manyCases(2, 301)
    renderAt('/lab/cases')

    expect(await screen.findByText('case0301')).toBeTruthy()
    expect(lastRequest()?.get('view')).toBe('open')
    expect(location()).toBe('/lab/cases')
    expect(tab('Open').getAttribute('aria-selected')).toBe('true')
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Open',
      'Needs review (1)',
      'Shipped',
      'All',
      'Auto-sent',
    ])
  })

  it('the All tab is ?view=all', async () => {
    net.open = manyCases(1, 301)
    net.all = manyCases(3, 401)
    renderAt('/lab/cases')
    await screen.findByText('case0301')

    fireEvent.click(tab('All'))

    expect(await screen.findByText('case0403')).toBeTruthy()
    expect(location()).toBe('/lab/cases?view=all')
    expect(lastRequest()?.get('view')).toBe('all')
    expect(tab('All').getAttribute('aria-selected')).toBe('true')
  })

  it('the Shipped tab lists by ship date and shows the date', async () => {
    net.shipped = shippedCases(2)
    renderAt('/lab/cases')
    await screen.findByText('abcdef12')

    fireEvent.click(tab('Shipped'))

    expect(await screen.findByText('case0501')).toBeTruthy()
    expect(location()).toBe('/lab/cases?view=shipped')
    expect(lastRequest()?.get('view')).toBe('shipped')
    const table = screen.getByRole('table')
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((h) => h.textContent)
    expect(headers).toContain('Shipped')
    const shippedAt = net.shipped[0].shippedAt!
    const time = rowOf('case0501').querySelector(`time[datetime="${shippedAt}"]`)
    expect(time).not.toBeNull()
    // Rows in the order the API gives: newest shipped first.
    const ids = within(table)
      .getAllByRole('link')
      .map((a) => a.textContent)
    expect(ids).toEqual(['case0501', 'case0502'])
  })

  it('says when nothing has shipped yet', async () => {
    renderAt('/lab/cases?view=shipped')
    expect(await screen.findByText('No shipped cases yet.')).toBeTruthy()
  })

  it('says when no case is open', async () => {
    net.open = []
    renderAt('/lab/cases')
    expect(await screen.findByText('No open cases.')).toBeTruthy()
  })

  it('Next on Shipped moves to page 2 and keeps the tab in the URL', async () => {
    net.shipped = shippedCases(25)
    renderAt('/lab/cases?view=shipped')
    await screen.findByText('case0501')

    fireEvent.click(nextButton())

    expect(await screen.findByText('case0521')).toBeTruthy()
    expect(location()).toBe('/lab/cases?view=shipped&page=2')
    expect(lastRequest()?.get('view')).toBe('shipped')
    expect(lastRequest()?.get('page')).toBe('2')
    expect(tab('Shipped').getAttribute('aria-selected')).toBe('true')
  })

  it('the Auto-sent tab pages and keeps the review count', async () => {
    net.review = manyCases(4, 101)
    net.auto = autoSent(25)
    renderAt('/lab/cases?view=auto')

    expect(await screen.findByText('auto0001')).toBeTruthy()
    expect(within(pager()).getByText('Requests 1–20 of 25')).toBeTruthy()
    expect(reviewTab().textContent).toBe('Needs review (4)')
    // The review count comes from the first page of open cases.
    expect(Object.fromEntries(net.requests[0])).toEqual({
      view: 'open',
      page: '1',
      pageSize: '20',
    })

    fireEvent.click(nextButton())

    expect(await screen.findByText('auto0021')).toBeTruthy()
    expect(location()).toBe('/lab/cases?view=auto&page=2')
    expect(net.autoRequests.at(-1)?.get('page')).toBe('2')
    expect(within(pager()).getByText('Requests 21–25 of 25')).toBeTruthy()
    expect(reviewTab().textContent).toBe('Needs review (4)')
  })

  it('lists a case sent automatically twice on two rows', async () => {
    const [first] = autoSent(1)
    net.auto = [
      { ...first, sentAt: '2026-12-02T09:00:00.000Z' },
      { ...first, status: 'DECIDED', choice: 'RESCAN' },
    ]
    const errors: unknown[] = []
    const original = console.error
    console.error = (...args: unknown[]) => errors.push(args)
    try {
      renderAt('/lab/cases?view=auto')
      expect(await screen.findAllByText('auto0001')).toHaveLength(2)
    } finally {
      console.error = original
    }
    expect(errors).toEqual([])
  })

  it('marks synthetic cases in the case table and says what the mark means', async () => {
    const [real, generated] = shippedCases(2)
    net.shipped = [real, { ...generated, synthetic: true }]
    renderAt('/lab/cases?view=shipped')
    await screen.findByText('case0501')

    expect(within(rowOf('case0502')).getByText('Synthetic')).toBeTruthy()
    expect(within(rowOf('case0501')).queryByText('Synthetic')).toBeNull()
    expect(
      screen.getByText('Rows marked Synthetic are generated history, not real cases.'),
    ).toBeTruthy()
    // The mark sits beside the link, so the link keeps the short id as its name.
    expect(screen.getByRole('link', { name: 'case0502' })).toBeTruthy()
  })

  it('has no synthetic line over a table of real cases only', async () => {
    net.shipped = shippedCases(2)
    renderAt('/lab/cases?view=shipped')
    await screen.findByText('case0501')

    expect(screen.queryByText('Synthetic')).toBeNull()
    expect(screen.queryByText(/Rows marked Synthetic/)).toBeNull()
  })

  it('marks synthetic cases in the Auto-sent table', async () => {
    const [real, generated] = autoSent(2)
    net.auto = [real, { ...generated, synthetic: true }]
    renderAt('/lab/cases?view=auto')
    await screen.findByText('auto0001')

    expect(within(rowOf('auto0002')).getByText('Synthetic')).toBeTruthy()
    expect(within(rowOf('auto0001')).queryByText('Synthetic')).toBeNull()
    expect(
      screen.getByText('Rows marked Synthetic are generated history, not real cases.'),
    ).toBeTruthy()
  })

  it('lays each Auto-sent request out as a card: the whole row a link, every field named', async () => {
    net.auto = autoSent(1)
    renderAt('/lab/cases?view=auto')
    await screen.findByText('auto0001')

    const row = rowOf('auto0001')
    expect(row.className).toContain('case-row')
    expect(row.closest('table')?.className).toContain('auto-register')
    // The link's hit area is stretched over the card by the row-link rule.
    expect(within(row).getByRole('link', { name: 'auto0001' }).className).toBe('row-link')
    const labelled = [...row.querySelectorAll('td[data-label]')].map((td) => [
      td.getAttribute('data-label'),
      td.textContent,
    ])
    expect(labelled).toEqual([
      ['Doctor', 'Dr. A. Lee'],
      ['Tooth', '36'],
      ['Policy', '#3'],
      ['Sent', expect.any(String)],
      ['Outcome', 'Sent'],
    ])
  })

  it('a case opened from Shipped page 2 links back to Shipped page 2', async () => {
    net.shipped = shippedCases(25)
    renderAt('/lab/cases?view=shipped&page=2')
    await screen.findByText('case0521')

    fireEvent.click(screen.getByRole('link', { name: 'case0521' }))
    fireEvent.click(await screen.findByRole('link', { name: 'All cases' }))

    expect(await screen.findByText('case0521')).toBeTruthy()
    expect(location()).toBe('/lab/cases?view=shipped&page=2')
    expect(tab('Shipped').getAttribute('aria-selected')).toBe('true')
  })
})
