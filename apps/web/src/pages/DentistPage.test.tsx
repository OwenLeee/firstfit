import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  DentistRequestView,
  DentistRescanReceivedView,
  DentistResolvedView,
} from '../api'

const net = vi.hoisted(() => ({
  handler: (async () => new Response('{}')) as (
    req: Request,
  ) => Promise<Response>,
}))
globalThis.fetch = ((input: Request) => net.handler(input)) as typeof fetch

vi.mock('@react-three/fiber', () => ({ useLoader: { clear() {} } }))
vi.mock('@react-three/drei', () => ({ useGLTF: { clear() {} } }))
vi.mock('three/examples/jsm/loaders/STLLoader.js', () => ({ STLLoader: class {} }))
vi.mock('../viewer/HeatmapViewer', () => ({
  HeatmapViewer: ({
    heatmapUrl,
    minClearanceText,
  }: {
    heatmapUrl: string
    minClearanceText?: string
  }) => {
    if (heatmapUrl.includes('broken')) throw new Error('GLB failed')
    return (
      <div data-testid="viewer" data-url={heatmapUrl} data-pin={minClearanceText ?? ''} />
    )
  },
}))

const { DentistPage } = await import('./DentistPage')

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

const view = (over: Partial<DentistRequestView> = {}): DentistRequestView => ({
  caseRef: 'abcd1234',
  toothFdi: 36,
  doctorName: 'Dr Lee',
  labName: 'Bright Lab',
  message: {
    subject: 'Margin check',
    body: 'Please choose how to continue.',
    cited_findings: [],
    options: [
      { key: 'rescan', label: 'Rescan the tooth', consequence: 'New scan' },
      { key: 'proceed', label: 'Proceed as is', consequence: 'Accept risk' },
      { key: 'call_me', label: 'Call me', consequence: 'We talk' },
    ],
  },
  heatmapUrl: 'https://files/heatmap.glb',
  opposingUrl: null,
  roi: { center: [0, 0, 0], radius_mm: 8 },
  minPoint: null,
  minClearanceMm: 0.3,
  thresholdMm: 0.5,
  state: 'awaiting',
  decision: null,
  expiresAt: '2030-01-01T00:00:00.000Z',
  ...over,
})

const LABELS = { RESCAN: 'Rescan now', PROCEED: 'Proceed as is', CALL_ME: 'Call me' }

const recorded = (choice: 'RESCAN' | 'PROCEED' | 'CALL_ME') =>
  view({
    state: 'decided',
    decision: {
      choice,
      label: LABELS[choice],
      decidedBy: 'DENTIST',
      decidedAt: '2026-01-01T00:00:00.000Z',
    },
  })

/** A resolved link: who asked and what was recorded, no message and no scan. */
const resolved = (): DentistResolvedView => ({
  caseRef: 'abcd1234',
  toothFdi: 36,
  doctorName: 'Dr Lee',
  labName: 'Bright Lab',
  state: 'resolved',
  decision: {
    choice: 'RESCAN',
    label: LABELS.RESCAN,
    decidedBy: 'DENTIST',
    decidedAt: '2026-01-01T00:00:00.000Z',
  },
  expiresAt: '2030-01-01T00:00:00.000Z',
})

/** A flagged rescan: same minimal shape as a resolved link. */
const received = (): DentistRescanReceivedView => ({
  ...resolved(),
  state: 'rescan_received',
})

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/d/tok']}>
        <Routes>
          <Route path="/d/:token" element={<DentistPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

/** Serves GET with `get` and POST with `post`, recording POST bodies. */
function serve(get: () => Response, post?: () => Response) {
  const posts: unknown[] = []
  net.handler = async (req) => {
    if (req.method === 'POST') {
      posts.push(await req.json())
      return post ? post() : json(200, view())
    }
    return get()
  }
  return posts
}

describe('DentistPage', () => {
  beforeEach(() => {
    net.handler = async () => json(200, view())
  })

  it('renders the request with its options', async () => {
    serve(() => json(200, view()))
    renderPage()
    expect(await screen.findByText('Margin check')).toBeTruthy()
    expect(screen.getByText('Bright Lab · Case abcd1234')).toBeTruthy()
    expect(screen.getByText('Rescan the tooth')).toBeTruthy()
    expect(screen.getByText('Proceed as is')).toBeTruthy()
    expect(screen.getByText('Call me')).toBeTruthy()
  })

  it('sends the chosen option and who is deciding', async () => {
    const posts = serve(() => json(200, view()), () => json(200, recorded('PROCEED')))
    renderPage()
    await screen.findByText('Margin check')
    fireEvent.click(screen.getByLabelText('Assistant'))
    fireEvent.click(screen.getByText('Proceed as is'))
    await waitFor(() =>
      expect(posts).toEqual([{ choice: 'PROCEED', decidedBy: 'ASSISTANT' }]),
    )
    expect(
      await screen.findByText(
        'Thanks — the lab will proceed as is. The lab has been notified.',
      ),
    ).toBeTruthy()
  })

  it('disables the options while the choice is being sent', async () => {
    let release: (r: Response) => void = () => {}
    net.handler = async (req) =>
      req.method === 'POST'
        ? new Promise<Response>((resolve) => (release = resolve))
        : json(200, view())
    renderPage()
    await screen.findByText('Margin check')
    fireEvent.click(screen.getByText('Rescan the tooth'))
    await waitFor(() =>
      expect(
        (screen.getByText('Call me').closest('button') as HTMLButtonElement)
          .disabled,
      ).toBe(true),
    )
    expect(
      (screen.getByText('Proceed as is').closest('button') as HTMLButtonElement)
        .disabled,
    ).toBe(true)
    release(json(200, recorded('RESCAN')))
    await screen.findByText(/rescan requested/)
  })

  it('says a link that is not valid is not valid', async () => {
    serve(() => json(404, {}))
    renderPage()
    expect(await screen.findByText('This link is not valid.')).toBeTruthy()
  })

  it('shows the expired message for an expired link', async () => {
    serve(() => json(410, { message: 'This link has expired.' }))
    renderPage()
    expect(await screen.findByText('This link has expired.')).toBeTruthy()
  })

  it('shows an earlier choice as already recorded when the page opens', async () => {
    serve(() => json(200, recorded('PROCEED')))
    renderPage()
    expect(
      await screen.findByText('This choice was already recorded: Proceed as is'),
    ).toBeTruthy()
  })

  it('names a recorded choice by the label the API gives, even without that option', async () => {
    const v = recorded('RESCAN')
    serve(() =>
      json(200, {
        ...v,
        message: { ...v.message, options: v.message.options.slice(1) },
      }),
    )
    renderPage()
    expect(
      await screen.findByText('This choice was already recorded: Rescan now'),
    ).toBeTruthy()
  })

  it('a resolved link says the rescan was received and offers nothing else', async () => {
    serve(() =>
      json(200, resolved()),
    )
    renderPage()
    expect(await screen.findByText('Rescan received, all good')).toBeTruthy()
    expect(screen.getByText('Bright Lab · Case abcd1234')).toBeTruthy()
    expect(
      screen.getByText(
        "The new scan passed the lab's check, so there's nothing more to do.",
      ),
    ).toBeTruthy()
    expect(screen.queryByTestId('viewer')).toBeNull()
    expect(screen.queryByText(/scan view is not available/)).toBeNull()
    expect(screen.queryByText(/already recorded/)).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('a rescan_received link says the lab will be in touch and quotes nothing', async () => {
    serve(() => json(200, received()))
    renderPage()
    expect(
      await screen.findByText('Rescan received; the lab will be in touch'),
    ).toBeTruthy()
    expect(screen.getByText('Bright Lab · Case abcd1234')).toBeTruthy()
    expect(screen.queryByText('Margin check')).toBeNull()
    expect(screen.queryByText(/0\.60/)).toBeNull()
    expect(screen.queryByTestId('viewer')).toBeNull()
    expect(screen.queryByText(/scan view is not available/)).toBeNull()
    expect(screen.queryByText(/already recorded/)).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('a 409 carrying rescan_received shows that page', async () => {
    serve(
      () => json(200, view()),
      () => json(409, received()),
    )
    renderPage()
    await screen.findByText('Margin check')
    fireEvent.click(screen.getByText('Rescan the tooth'))
    expect(
      await screen.findByText('Rescan received; the lab will be in touch'),
    ).toBeTruthy()
    expect(screen.queryByText('Margin check')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('a 409 carrying the minimal resolved body shows the resolved page', async () => {
    serve(
      () => json(200, view()),
      () => json(409, resolved()),
    )
    renderPage()
    await screen.findByText('Margin check')
    fireEvent.click(screen.getByText('Rescan the tooth'))
    expect(await screen.findByText('Rescan received, all good')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('409 with a recorded choice names the choice and does not say thanks', async () => {
    serve(
      () => json(200, view()),
      () => json(409, recorded('CALL_ME')),
    )
    renderPage()
    await screen.findByText('Margin check')
    fireEvent.click(screen.getByText('Rescan the tooth'))
    expect(
      await screen.findByText('This choice was already recorded: Call me'),
    ).toBeTruthy()
    expect(screen.queryByText(/Thanks/)).toBeNull()
  })

  it('409 without a recorded choice says the case is no longer waiting', async () => {
    serve(
      () => json(200, view()),
      () => json(409, view({ state: 'awaiting', decision: null })),
    )
    renderPage()
    await screen.findByText('Margin check')
    fireEvent.click(screen.getByText('Rescan the tooth'))
    expect(
      await screen.findByText('This case is no longer waiting for a decision'),
    ).toBeTruthy()
    expect(screen.queryByText(/Thanks/)).toBeNull()
  })

  it('asks who is deciding before it offers the options', async () => {
    serve(() => json(200, view()))
    renderPage()
    await screen.findByText('Margin check')
    const who = screen.getByRole('group', { name: 'Who is deciding?' })
    const options = screen.getByRole('group', { name: 'Your decision' })
    expect(
      who.compareDocumentPosition(options) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('keeps showing the scan it first loaded after the choice is sent', async () => {
    serve(
      () => json(200, view({ heatmapUrl: 'https://files/heatmap.glb?sig=first' })),
      () =>
        json(200, {
          ...recorded('RESCAN'),
          heatmapUrl: 'https://files/heatmap.glb?sig=second',
        }),
    )
    renderPage()
    const viewer = await screen.findByTestId('viewer')
    expect(viewer.dataset.url).toBe('https://files/heatmap.glb?sig=first')
    fireEvent.click(screen.getByText('Rescan the tooth'))
    await screen.findByText(/rescan requested/)
    expect(screen.getByTestId('viewer').dataset.url).toBe(
      'https://files/heatmap.glb?sig=first',
    )
  })

  it('loads a fresh scan link when the view is reloaded after a failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const reloadPage = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload: reloadPage })
    let url = 'https://files/heatmap.glb?sig=broken'
    serve(() => json(200, view({ heatmapUrl: url })))
    renderPage()
    const reload = await screen.findByRole('button', { name: 'Reload view' })
    url = 'https://files/heatmap.glb?sig=fresh'
    fireEvent.click(reload)
    const viewer = await screen.findByTestId('viewer')
    expect(viewer.dataset.url).toBe('https://files/heatmap.glb?sig=fresh')
    expect(reloadPage).not.toHaveBeenCalled()
    vi.mocked(console.error).mockRestore()
    vi.unstubAllGlobals()
  })

  it('offers to try again when the request fails to load', async () => {
    let status = 500
    serve(() => (status === 500 ? json(500, {}) : json(200, view())))
    renderPage()
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Something went wrong',
    )
    status = 200
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Margin check')).toBeTruthy()
  })

  it('shows a measurement just under the minimum as under it', async () => {
    serve(() => json(200, view({ minClearanceMm: 0.996, thresholdMm: 1 })))
    renderPage()
    expect((await screen.findByText(/^0\.996/)).textContent).toBe('0.996mm')
    expect(screen.getByText('1.00 mm required')).toBeTruthy()
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe(
      '0.996 mm measured; required 1.00 mm',
    )
  })

  it('shows a measurement that passes with two decimals', async () => {
    serve(() => json(200, view({ minClearanceMm: 0.8, thresholdMm: 0.5 })))
    renderPage()
    expect((await screen.findByText(/^0\.80/)).textContent).toBe('0.80mm')
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe(
      '0.80 mm measured; required 0.50 mm',
    )
  })

  it('labels the pin with the text of the readout', async () => {
    serve(() => json(200, view({ minClearanceMm: 0.996, thresholdMm: 1 })))
    renderPage()
    expect((await screen.findByTestId('viewer')).dataset.pin).toBe('0.996')
  })

  it('labels the pin of a passing value with two decimals', async () => {
    serve(() => json(200, view({ minClearanceMm: 0.8, thresholdMm: 0.5 })))
    renderPage()
    expect((await screen.findByTestId('viewer')).dataset.pin).toBe('0.80')
  })
})
