import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaseDetail } from '../api'
import type { HeatmapViewerProps } from '../viewer/HeatmapViewer'

const net = vi.hoisted(() => ({
  /** Every request, as "METHOD /path". */
  requests: [] as string[],
  handler: (async () => new Response('{}')) as (req: Request) => Promise<Response>,
}))
globalThis.fetch = (async (req: Request) => {
  net.requests.push(`${req.method} ${new URL(req.url).pathname}`)
  return net.handler(req)
}) as typeof fetch

const loaders = vi.hoisted(() => ({ clearGltf: vi.fn(), clearStl: vi.fn() }))
vi.mock('@react-three/fiber', () => ({ useLoader: { clear: loaders.clearStl } }))
vi.mock('@react-three/drei', () => ({ useGLTF: { clear: loaders.clearGltf } }))
vi.mock('three/examples/jsm/loaders/STLLoader.js', () => ({ STLLoader: class {} }))
// The viewer shows the URLs it is given and offers the opposing arch's retry.
vi.mock('../viewer/HeatmapViewer', () => ({
  HeatmapViewer: (p: HeatmapViewerProps) => (
    <div
      data-testid="viewer"
      data-heatmap={p.heatmapUrl}
      data-opposing={p.opposingUrl ?? ''}
      data-pin={p.minClearanceText ?? ''}
    >
      <button type="button" onClick={p.onRetryOpposing}>
        Try the opposing arch again
      </button>
    </div>
  ),
}))

const { CaseDetailPage } = await import('./CaseDetailPage')

const ID = 'abcdef12-0000-4000-8000-000000000001'

function caseWith(over: Partial<CaseDetail> = {}): CaseDetail {
  return {
    id: ID,
    status: 'QC_PASSED',
    toothFdi: 36,
    doctorName: 'Dr Lee',
    doctorId: '00000000-0000-4000-8000-00000000d001',
    guaranteeStatus: 'NOT_APPLICABLE',
    minClearanceMm: 1.4,
    thresholdMm: 1,
    qcError: null,
    approvalMode: null,
    createdAt: '2026-03-04T09:15:00.000Z',
    updatedAt: '2026-03-04T09:20:00.000Z',
    shippedAt: null,
    thresholdRangeMm: null,
    material: null,
    materialName: null,
    materialSource: null,
    timeline: [],
    rx: null,
    roi: { center: [0, 0, 0], radius_mm: 8 },
    qcRun: null,
    findings: [],
    heatmapUrl: 'https://files/heatmap.glb?sig=1',
    heatmapFileId: 'heatmap-file',
    opposingUrl: 'https://files/opposing.stl?sig=1',
    opposingFileId: 'opposing-file',
    minPoint: [1, 2, 3],
    decision: null,
    events: [],
    chain: { valid: true, brokenAtSeq: null },
    synthetic: false,
    remake: null,
    ...over,
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })

/** Serves the case; each GET may answer differently. */
function serveCase(...answers: (() => Response)[]) {
  let n = 0
  net.handler = async (req) => {
    if (req.method !== 'GET') return json(202, {})
    const answer = answers[Math.min(n, answers.length - 1)]
    n += 1
    return answer()
  }
}

/** Opens the case directly, or from the list with the state its links carry. */
function renderPage(state?: unknown) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[{ pathname: `/lab/cases/${ID}`, state }]}>
        <Routes>
          <Route path="/lab/cases/:id" element={<CaseDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const caseGets = () => net.requests.filter((r) => r === `GET /api/cases/${ID}`)

describe('CaseDetailPage', () => {
  beforeEach(() => {
    net.requests = []
    loaders.clearGltf.mockReset()
    loaders.clearStl.mockReset()
  })

  it('fetches a fresh opposing arch URL when the opposing arch is retried', async () => {
    serveCase(
      () => json(200, caseWith()),
      () =>
        json(
          200,
          caseWith({
            heatmapUrl: 'https://files/heatmap.glb?sig=2',
            opposingUrl: 'https://files/opposing.stl?sig=2',
          }),
        ),
    )
    renderPage()
    const viewer = await screen.findByTestId('viewer')
    expect(viewer.dataset.opposing).toBe('https://files/opposing.stl?sig=1')
    fireEvent.click(screen.getByRole('button', { name: 'Try the opposing arch again' }))
    await waitFor(() =>
      expect(screen.getByTestId('viewer').dataset.opposing).toBe(
        'https://files/opposing.stl?sig=2',
      ),
    )
    expect(caseGets()).toHaveLength(2)
    expect(loaders.clearStl).toHaveBeenCalledWith(
      expect.anything(),
      'https://files/opposing.stl?sig=1',
    )
    // The scan itself is the same file, so its view is not reloaded.
    expect(screen.getByTestId('viewer').dataset.heatmap).toBe(
      'https://files/heatmap.glb?sig=1',
    )
  })

  it('keeps a follow-up conflict notice after the refetched case has moved on', async () => {
    const followUp = caseWith({
      status: 'FOLLOW_UP',
      decision: {
        id: 'dec-1',
        status: 'DECIDED',
        approvalMode: 'AUTO_POLICY',
        policy: null,
        aiDraft: null,
        optionLabels: { rescan: 'Rescan now', proceed: 'Proceed as is', call_me: 'Call me' },
        draftError: null,
        finalMessage: null,
        reviewedBy: null,
        tokenExpiresAt: null,
        choice: 'CALL_ME',
        decidedBy: 'DENTIST',
        decidedAt: '2026-03-04T10:00:00.000Z',
      },
    })
    let gets = 0
    net.handler = async (req) => {
      if (req.method === 'POST') {
        return json(409, {
          message: 'This case is no longer waiting for a follow-up.',
          status: 'READY_FOR_DESIGN',
        })
      }
      gets += 1
      return json(200, gets === 1 ? followUp : { ...followUp, status: 'READY_FOR_DESIGN' })
    }
    renderPage()
    fireEvent.click(await screen.findByRole('radio', { name: 'Dentist will rescan' }))
    fireEvent.change(screen.getByLabelText('What was agreed'), {
      target: { value: 'Rescan on Thursday' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Record outcome' }))

    // The refetched case is no longer in follow-up: the form is gone, the notice stays.
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Follow-up' })).toBeNull())
    expect(gets).toBe(2)
    expect(screen.getByRole('alert').textContent).toContain(
      'Not recorded: the case is now Ready for design.',
    )
  })

  it('links back to the list page and tab the case was opened from', async () => {
    serveCase(() => json(200, caseWith()))
    renderPage({ listSearch: '?view=review&page=2' })
    await screen.findByTestId('viewer')
    expect(
      screen.getByRole('link', { name: 'All cases' }).getAttribute('href'),
    ).toBe('/lab/cases?view=review&page=2')
  })

  it("links the doctor's name to the dentist's page", async () => {
    serveCase(() => json(200, caseWith()))
    renderPage()
    await screen.findByTestId('viewer')
    expect(screen.getByRole('link', { name: 'Dr Lee' }).getAttribute('href')).toBe(
      '/lab/doctors/00000000-0000-4000-8000-00000000d001',
    )
  })

  it('links back to the first page of every case when opened directly', async () => {
    serveCase(() => json(200, caseWith()))
    renderPage()
    await screen.findByTestId('viewer')
    expect(
      screen.getByRole('link', { name: 'All cases' }).getAttribute('href'),
    ).toBe('/lab/cases')
  })

  it('ignores a return address that is not a list search', async () => {
    serveCase(() => json(200, caseWith()))
    renderPage({ listSearch: '//elsewhere.example' })
    await screen.findByTestId('viewer')
    expect(
      screen.getByRole('link', { name: 'All cases' }).getAttribute('href'),
    ).toBe('/lab/cases')
  })

  it('says plainly when there is no such case, without retrying', async () => {
    serveCase(() => json(404, { statusCode: 404, message: 'Not Found' }))
    renderPage()
    expect((await screen.findByRole('alert')).textContent).toBe(
      'There is no case at this address.',
    )
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(screen.getByRole('link', { name: 'All cases' })).toBeTruthy()
  })

  it('offers to try again when the case fails to load', async () => {
    serveCase(
      () => json(500, {}),
      () => json(200, caseWith()),
    )
    renderPage()
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Loading the case failed',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('viewer')).toBeTruthy()
    expect(caseGets()).toHaveLength(2)
  })

  it('shows a value just under the minimum as under it, never as a pass', async () => {
    serveCase(() =>
      json(200, caseWith({ status: 'QC_FLAGGED', minClearanceMm: 0.996, thresholdMm: 1 })),
    )
    renderPage()
    const m = within(await screen.findByRole('region', { name: 'Measurement' }))
    expect(m.getByText(/^0\.996/).textContent).toBe('0.996mm')
    expect(m.getByText('\u22120.004 mm')).toBeTruthy()
    expect(m.getByText('Flag')).toBeTruthy()
    expect(m.getByText(/short/).textContent).toBe(
      'At 1.00 mm, the minimum point is 0.004 mm short.',
    )
    expect(m.getByRole('img').getAttribute('aria-label')).toBe(
      '0.996 mm measured; required 1.00 mm',
    )
    expect(m.queryByText(/\+0\.00/)).toBeNull()
    expect(m.queryByText(/0\.00 mm short/)).toBeNull()
    expect(screen.getByTestId('viewer').dataset.pin).toBe('0.996')
  })

  it('labels the pin against the recorded minimum, whatever the slider previews', async () => {
    serveCase(() => json(200, caseWith({ minClearanceMm: 1.496, thresholdMm: 1 })))
    renderPage()
    const viewer = await screen.findByTestId('viewer')
    expect(viewer.dataset.pin).toBe('1.50')
    fireEvent.change(screen.getByRole('slider', { name: 'Required minimum' }), {
      target: { value: '1.5' },
    })
    expect(screen.getByTestId('viewer').dataset.pin).toBe('1.50')
  })

  describe('measurement', () => {
    const measurement = async () =>
      within(await screen.findByRole('region', { name: 'Measurement' }))

    it('shows a passing case with its margin', async () => {
      serveCase(() => json(200, caseWith({ minClearanceMm: 1.4, thresholdMm: 1 })))
      renderPage()
      const m = await measurement()
      expect(m.getByText(/^1\.40/).textContent).toBe('1.40mm')
      expect(m.getByText('≥ 1.00 mm')).toBeTruthy()
      expect(m.getByText('+0.40 mm')).toBeTruthy()
      expect(m.getByText('Pass')).toBeTruthy()
      expect(m.getByText(/to spare/).textContent).toBe(
        'At 1.00 mm, the minimum point meets the requirement with 0.40 mm to spare.',
      )
    })

    it('shows a failing case with its shortfall', async () => {
      serveCase(() =>
        json(200, caseWith({ status: 'QC_FLAGGED', minClearanceMm: 0.6, thresholdMm: 1 })),
      )
      renderPage()
      const m = await measurement()
      expect(m.getByText(/^0\.60/).textContent).toBe('0.60mm')
      expect(m.getByText('\u22120.40 mm')).toBeTruthy()
      expect(m.getByText('Flag')).toBeTruthy()
      expect(m.getByText(/short/).textContent).toBe(
        'At 1.00 mm, the minimum point is 0.40 mm short.',
      )
    })

    it('says a case without a result is not measured yet', async () => {
      serveCase(() =>
        json(
          200,
          caseWith({
            status: 'QC_RUNNING',
            minClearanceMm: null,
            heatmapUrl: null,
            heatmapFileId: null,
            minPoint: null,
          }),
        ),
      )
      renderPage()
      const m = await measurement()
      expect(m.getByText('Not measured yet')).toBeTruthy()
      expect(m.queryByText('Deviation')).toBeNull()
      expect(m.queryByText('Pass')).toBeNull()
      expect(m.queryByText('Flag')).toBeNull()
      expect(screen.getByText('No heatmap yet — it appears once QC has run.')).toBeTruthy()
    })

    it('says a measured case with no stored scan has no scan view', async () => {
      serveCase(() =>
        json(200, caseWith({ minClearanceMm: 2.38, heatmapUrl: null, heatmapFileId: null })),
      )
      renderPage()
      await measurement()
      expect(screen.getByText('No scan file is stored for this case.')).toBeTruthy()
      expect(screen.queryByText(/appears once QC has run/)).toBeNull()
      // With no scan shown, the slider's help does not promise colours.
      expect(screen.queryByText(/The colours/)).toBeNull()
      expect(
        screen.getByText(
          'Drag to preview another minimum. The measurement and the result follow.',
        ),
      ).toBeTruthy()
    })
  })

  it('previews another minimum on the slider and resets to the recorded one', async () => {
    serveCase(() => json(200, caseWith({ minClearanceMm: 1.4, thresholdMm: 1 })))
    renderPage()
    const slider = await screen.findByRole('slider', { name: 'Required minimum' })
    fireEvent.change(slider, { target: { value: '1.5' } })

    expect(screen.getByText(/^Preview at/).textContent).toBe(
      'Preview at 1.50 mm. The recorded result stays at 1.00 mm.',
    )
    const m = within(screen.getByRole('region', { name: 'Measurement' }))
    expect(m.getByText('Flag')).toBeTruthy()
    expect(m.getByText(/short/).textContent).toBe(
      'At 1.50 mm, the minimum point is 0.10 mm short.',
    )
    expect(
      screen.getByText('Recorded QC result').parentElement?.textContent,
    ).toContain('Pass')

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect((slider as HTMLInputElement).value).toBe('1')
    expect(screen.queryByText(/^Preview at/)).toBeNull()
    expect(m.getByText('Pass')).toBeTruthy()
  })

  it('shows a QC error and asks for a retry', async () => {
    serveCase(() =>
      json(
        200,
        caseWith({
          status: 'RECEIVED',
          qcError: 'The engine did not answer',
          minClearanceMm: null,
          heatmapUrl: null,
          heatmapFileId: null,
        }),
      ),
    )
    renderPage()
    expect((await screen.findByRole('alert')).textContent).toContain(
      'QC failed: The engine did not answer',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Retry QC' }))
    await waitFor(() =>
      expect(net.requests).toContain(`POST /api/cases/${ID}/qc/retry`),
    )
  })

  it('does not claim a measured pass for a case checked by hand with no QC run', async () => {
    serveCase(() =>
      json(
        200,
        caseWith({
          status: 'SHIPPED',
          synthetic: true,
          shippedAt: '2026-03-10T15:30:00.000Z',
          guaranteeStatus: 'NOT_APPLICABLE',
          minClearanceMm: null,
          qcRun: null,
          heatmapUrl: null,
          heatmapFileId: null,
          opposingUrl: null,
          opposingFileId: null,
          minPoint: null,
          timeline: [
            { key: 'scan-submitted', label: 'Scan submitted', at: '2026-03-04T09:14:00.000Z' },
            { key: 'ingested', label: 'Ingested', at: '2026-03-04T09:15:00.000Z' },
            {
              key: 'qc-outside-3',
              label: 'Checked by hand outside FirstFit',
              at: '2026-03-04T09:45:00.000Z',
              runNumber: 1,
            },
            { key: 'shipped-5', label: 'Shipped', at: '2026-03-10T15:30:00.000Z', runNumber: 1 },
          ],
        }),
      ),
    )
    renderPage()
    const m = within(await screen.findByRole('region', { name: 'Measurement' }))
    expect(m.getByText('Not measured yet')).toBeTruthy()
    expect(screen.queryByText('Recorded QC result')).toBeNull()
    expect(screen.queryByText(/^pass$/i)).toBeNull()
    expect(document.body.textContent).not.toMatch(/0\.00\s*mm/)
    expect(screen.getByText('Checked by hand outside FirstFit')).toBeTruthy()
    expect(screen.queryByText(/appears once QC has run/)).toBeNull()
  })

  describe('shipping and remakes', () => {
    /** Serves the case and answers each POST with the given reply, keeping its body. */
    function serve(c: CaseDetail, post: () => Response, after?: CaseDetail) {
      const posts: { path: string; body: unknown }[] = []
      let gets = 0
      net.handler = async (req) => {
        if (req.method === 'POST') {
          posts.push({ path: new URL(req.url).pathname, body: await req.json() })
          return post()
        }
        gets += 1
        return json(200, gets > 1 && after ? after : c)
      }
      return posts
    }

    it('marks a passed case shipped by the name given', async () => {
      const posts = serve(caseWith(), () => json(200, { shippedAt: '2026-03-05T09:00:00.000Z' }))
      renderPage()
      const shipping = within(await screen.findByRole('region', { name: 'Shipping' }))
      expect(shipping.queryByText(/open questions/)).toBeNull()
      fireEvent.change(shipping.getByLabelText('Shipped by'), { target: { value: 'R. Diaz' } })
      fireEvent.click(shipping.getByRole('button', { name: 'Mark shipped' }))
      await waitFor(() => expect(posts).toHaveLength(1))
      expect(posts[0]).toEqual({
        path: `/api/cases/${ID}/ship`,
        body: { shippedBy: 'R. Diaz' },
      })
    })

    it('says the guarantee is not settled when a passed case still has Rx questions', async () => {
      serve(caseWith({ guaranteeStatus: 'PENDING_RX' }), () => json(200, {}))
      renderPage()
      const shipping = within(await screen.findByRole('region', { name: 'Shipping' }))
      expect(shipping.getByText(/The Rx still has open questions/).textContent).toContain(
        'the clearance guarantee is not settled',
      )
      const button = shipping.getByRole('button', { name: 'Mark shipped' }) as HTMLButtonElement
      expect(button.disabled).toBe(false)
    })

    it('shows a ship conflict as the page notice', async () => {
      const c = caseWith()
      serve(
        c,
        () => json(409, { message: 'Not passed', status: 'QC_FLAGGED' }),
        { ...c, status: 'QC_FLAGGED' },
      )
      renderPage()
      fireEvent.click(await screen.findByRole('button', { name: 'Mark shipped' }))
      expect((await screen.findByRole('alert')).textContent).toContain(
        'Not recorded: the case is now QC flagged.',
      )
      await waitFor(() => expect(screen.queryByRole('region', { name: 'Shipping' })).toBeNull())
      expect(screen.getByRole('alert')).toBeTruthy()
    })

    it('logs a remake and leaves the date out when it is cleared', async () => {
      const posts = serve(
        caseWith({ status: 'SHIPPED', shippedAt: '2026-03-05T09:00:00.000Z' }),
        () => json(201, { remakeId: 'r-1' }),
      )
      renderPage()
      expect(await screen.findByText(/^Shipped at/)).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Log remake' }))
      const form = within(screen.getByRole('form', { name: 'Log remake' }))
      const reason = form.getByLabelText('Reason') as HTMLSelectElement
      expect(
        Array.from(reason.querySelectorAll('optgroup')).map((g) => g.label),
      ).toEqual(['Clearance-related', 'Other', 'Cause not determinable from the record'])
      const date = form.getByLabelText('Requested on') as HTMLInputElement
      expect(date.value).toBe(date.max)
      fireEvent.change(reason, { target: { value: 'FRACTURE' } })
      fireEvent.change(date, { target: { value: '' } })
      fireEvent.click(form.getByRole('button', { name: 'Log remake' }))
      await waitFor(() => expect(posts).toHaveLength(1))
      expect(posts[0]).toEqual({
        path: `/api/cases/${ID}/remake`,
        body: { reason: 'FRACTURE', loggedBy: 'Lab technician' },
      })
    })

    /** A shade remake on a case that passed QC with a heatmap. */
    const shadeRemake = () =>
      ({
        id: 'r-1',
        reason: 'SHADE',
        reasonLabel: 'Shade',
        reasonGroup: 'other',
        requestedOn: '2026-03-06',
        note: '',
        loggedBy: 'Lab technician',
        loggedAt: '2026-03-06T09:00:00.000Z',
        suggestion: {
          kind: 'OUTSIDE_GUARANTEE',
          chargeRatePct: null,
          basis: {
            reasonGroup: 'other',
            shippedGuaranteeStatus: 'ELIGIBLE',
            hasQcRecord: true,
            dentistChoice: null,
            decidedBy: null,
            decidedAt: null,
            minClearanceMm: 1.4,
            followUp: null,
            logBrokenAtSeq: null,
          },
        },
        policyChargeRatePct: 50,
        decision: null,
        evidence: {
          qcRun: { id: 'run-1', attempt: 1, minClearanceMm: 1.4, thresholdMm: 1 },
          findings: [],
          dentistDecision: null,
          followUp: null,
          shippedGuaranteeStatus: 'ELIGIBLE',
          chain: { valid: true, brokenAtSeq: null },
        },
      }) satisfies CaseDetail['remake']

    it('shows one scan on a remake: the evidence, at the threshold used', async () => {
      const remake = shadeRemake()
      serveCase(() => json(200, caseWith({ status: 'REMAKE_REVIEW', remake })))
      renderPage()
      const evidence = await screen.findByRole('region', {
        name: 'Evidence from the original case',
      })
      expect(screen.getAllByTestId('viewer')).toHaveLength(1)
      expect(screen.getAllByRole('region', { name: 'Scan' })).toHaveLength(1)
      expect(within(evidence).getByRole('region', { name: 'Scan' })).toBeTruthy()
      expect(within(evidence).getByTestId('viewer')).toBeTruthy()
      expect(screen.queryByRole('slider')).toBeNull()
      expect(screen.getByText('Shade is outside the clearance guarantee')).toBeTruthy()
      expect(
        (screen.getByRole('radio', { name: /Normal remake/ }) as HTMLInputElement).checked,
      ).toBe(true)
    })

    it('shows no scan on a remake when the original case had no QC run', async () => {
      const base = shadeRemake()
      const remake = {
        ...base,
        suggestion: {
          ...base.suggestion,
          basis: { ...base.suggestion.basis, hasQcRecord: false, minClearanceMm: null },
        },
        evidence: { ...base.evidence, qcRun: null },
      }
      serveCase(() =>
        json(
          200,
          caseWith({
            status: 'REMAKE_REVIEW',
            remake,
            minClearanceMm: null,
            heatmapUrl: null,
            heatmapFileId: null,
            minPoint: null,
          }),
        ),
      )
      renderPage()
      await screen.findByRole('region', { name: 'Evidence from the original case' })
      expect(screen.queryAllByRole('region', { name: 'Scan' })).toHaveLength(0)
      expect(screen.queryAllByTestId('viewer')).toHaveLength(0)
    })

    it('captions a synthetic case', async () => {
      serveCase(() => json(200, caseWith({ synthetic: true })))
      renderPage()
      expect(await screen.findByText('Synthetic case')).toBeTruthy()
    })
  })
})
