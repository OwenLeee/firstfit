import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaseDetail, RemakeView } from '../api'
import type { HeatmapViewerProps } from '../viewer/HeatmapViewer'

const net = vi.hoisted(() => ({
  posts: [] as { path: string; body: unknown }[],
  next: null as { status: number; body: object } | null,
}))
globalThis.fetch = (async (input: Request) => {
  if (input.method === 'POST') {
    net.posts.push({
      path: `${input.method} ${new URL(input.url).pathname}`,
      body: await input.json(),
    })
  }
  const next = net.next ?? { status: 200, body: {} }
  net.next = null
  return new Response(JSON.stringify(next.body), {
    status: next.status,
    headers: { 'content-type': 'application/json' },
  })
}) as typeof fetch

vi.mock('@react-three/fiber', () => ({ useLoader: { clear: vi.fn() } }))
vi.mock('@react-three/drei', () => ({ useGLTF: { clear: vi.fn() } }))
vi.mock('three/examples/jsm/loaders/STLLoader.js', () => ({ STLLoader: class {} }))
vi.mock('../viewer/HeatmapViewer', () => ({
  HeatmapViewer: (p: HeatmapViewerProps) => (
    <div data-testid="viewer" data-threshold={p.thresholdMm} />
  ),
}))

const { RemakeSection } = await import('./RemakeSection')
const { CaseNoticeBanner, CaseNoticeProvider } = await import('../cases/CaseNotice')

const ID = 'abcdef12-0000-4000-8000-000000000001'
/** 17:04 local time on 18 Dec 2026, whatever the test machine's zone. */
const AT = new Date(2026, 11, 18, 17, 4).toISOString()

function remakeWith(over: Partial<RemakeView> = {}): RemakeView {
  return {
    id: 'remake-1',
    reason: 'TOO_THIN_OR_PERFORATED',
    reasonLabel: 'Too thin or perforated after adjustment',
    reasonGroup: 'clearance',
    requestedOn: '2026-12-19',
    note: '',
    loggedBy: 'Lab technician',
    loggedAt: AT,
    suggestion: {
      kind: 'CHARGE_PER_POLICY',
      chargeRatePct: 50,
      basis: {
        reasonGroup: 'clearance',
        shippedGuaranteeStatus: 'EXCLUDED',
        hasQcRecord: true,
        dentistChoice: 'PROCEED',
        decidedBy: 'DENTIST',
        decidedAt: AT,
        minClearanceMm: 0.6,
        followUp: null,
        logBrokenAtSeq: null,
      },
    },
    policyChargeRatePct: 50,
    decision: null,
    evidence: {
      qcRun: { id: 'run-1', attempt: 1, minClearanceMm: 0.6, thresholdMm: 1 },
      findings: [
        {
          id: 'f-1',
          type: 'CLEARANCE',
          severity: 'FLAG',
          measuredMm: 0.6,
          thresholdMm: 1,
          point: [1, 2, 3],
          text: null,
          detail: null,
        },
      ] as unknown as RemakeView['evidence']['findings'],
      dentistDecision: {
        choice: 'PROCEED',
        decidedBy: 'DENTIST',
        decidedAt: AT,
        sentAt: AT,
        subject: 'Tooth 36: occlusal clearance',
        body: 'The scan shows 0.60 mm against 1.00 mm.',
        hash: 'a1b2c3d4e5f6',
      },
      followUp: null,
      shippedGuaranteeStatus: 'EXCLUDED',
      chain: { valid: true, brokenAtSeq: null },
    },
    ...over,
  }
}

function caseWith(remake: RemakeView): CaseDetail {
  return {
    id: ID,
    status: remake.decision ? 'REMAKE_IN_PROGRESS' : 'REMAKE_REVIEW',
    toothFdi: 36,
    thresholdMm: 1,
    thresholdRangeMm: null,
    minClearanceMm: 0.6,
    guaranteeStatus: 'EXCLUDED',
    heatmapUrl: 'https://files/heatmap.glb?sig=1',
    heatmapFileId: 'heatmap-file',
    opposingUrl: null,
    opposingFileId: null,
    minPoint: [1, 2, 3],
    roi: { center: [0, 0, 0], radius_mm: 8 },
    remake,
  } as unknown as CaseDetail
}

function renderSection(remake: RemakeView) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <CaseNoticeProvider>
        <CaseNoticeBanner />
        <RemakeSection c={caseWith(remake)} remake={remake} onReloadCase={async () => {}} />
      </CaseNoticeProvider>
    </QueryClientProvider>,
  )
}

const radio = (name: RegExp | string) => screen.getByRole('radio', { name })
const noteBox = () => screen.getByRole('textbox', { name: /^Note/ })
const record = () => screen.getByRole('button', { name: 'Record decision' })

describe('RemakeSection', () => {
  beforeEach(() => {
    net.posts = []
    net.next = null
  })
  afterEach(cleanup)

  it('charge suggestion preselects Charged per policy with 50', () => {
    renderSection(remakeWith())
    expect(screen.getByRole('heading', { name: 'Remake' })).toBeTruthy()
    expect(screen.getByText('Charge per policy (50%)')).toBeTruthy()
    expect(
      screen.getByText(
        'Clearance-related remake; the dentist chose Proceed as is on 18 Dec 2026, 17:04, after a 0.60 mm finding',
      ),
    ).toBeTruthy()
    expect((radio(/Charged per policy/) as HTMLInputElement).checked).toBe(true)
    expect(screen.getByText('Suggested').closest('label')).toBe(
      radio(/Charged per policy/).closest('label'),
    )
    const rate = screen.getByRole('spinbutton', { name: /Rate charged/ }) as HTMLInputElement
    expect(rate.value).toBe('50')
    expect((noteBox() as HTMLTextAreaElement).required).toBe(false)
  })

  it('prefills the rate from the policy when the suggestion has none', () => {
    renderSection(
      remakeWith({
        suggestion: { ...remakeWith().suggestion, kind: 'COVERED', chargeRatePct: null },
        policyChargeRatePct: 40,
      }),
    )
    fireEvent.click(radio(/Charged per policy/))
    expect(
      (screen.getByRole('spinbutton', { name: /Rate charged/ }) as HTMLInputElement).value,
    ).toBe('40')
  })

  it('choosing Waived as goodwill makes the note required', async () => {
    renderSection(remakeWith())
    fireEvent.click(radio(/Waived as goodwill/))
    expect((noteBox() as HTMLTextAreaElement).required).toBe(true)
    expect(screen.getByText('Say why the decision differs from the suggestion')).toBeTruthy()
    expect((record() as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(noteBox(), { target: { value: 'Long-standing client' } })
    fireEvent.click(record())
    await waitFor(() => expect(net.posts).toHaveLength(1))
    expect(net.posts[0]).toEqual({
      path: `POST /api/cases/${ID}/remake/decision`,
      body: {
        outcome: 'WAIVED_GOODWILL',
        chargeRatePct: null,
        note: 'Long-standing client',
        decidedBy: 'Lab technician',
      },
    })
  })

  it('a rate other than the suggested one needs a note', () => {
    renderSection(remakeWith())
    fireEvent.change(screen.getByRole('spinbutton', { name: /Rate charged/ }), {
      target: { value: '30' },
    })
    expect((noteBox() as HTMLTextAreaElement).required).toBe(true)
  })

  it('technician judges preselects nothing and requires a note', () => {
    renderSection(
      remakeWith({
        suggestion: { ...remakeWith().suggestion, kind: 'TECHNICIAN_JUDGES', chargeRatePct: null },
      }),
    )
    expect(screen.getByText('Technician judges')).toBeTruthy()
    for (const r of screen.getAllByRole('radio')) {
      expect((r as HTMLInputElement).checked).toBe(false)
    }
    expect(screen.queryByText('Suggested')).toBeNull()
    expect((noteBox() as HTMLTextAreaElement).required).toBe(true)
    expect((record() as HTMLButtonElement).disabled).toBe(true)
  })

  it('a record that fails verification preselects nothing and says why', () => {
    const base = remakeWith()
    renderSection(
      remakeWith({
        suggestion: {
          kind: 'TECHNICIAN_JUDGES',
          chargeRatePct: null,
          basis: { ...base.suggestion.basis, shippedGuaranteeStatus: 'ELIGIBLE', logBrokenAtSeq: 5 },
        },
        evidence: { ...base.evidence, chain: { valid: false, brokenAtSeq: 5 } },
      }),
    )
    expect(
      screen.getByText(
        "Clearance-related remake; the case's record fails verification at event #5, so the stored guarantee status is not relied on",
      ),
    ).toBeTruthy()
    for (const r of screen.getAllByRole('radio')) {
      expect((r as HTMLInputElement).checked).toBe(false)
    }
    expect(screen.queryByText('Suggested')).toBeNull()
    expect((noteBox() as HTMLTextAreaElement).required).toBe(true)
  })

  it('a lab-recorded proceed shows the call note as evidence and preselects nothing', () => {
    const followUp = { recordedBy: 'M. Ortiz', recordedAt: AT, note: 'Agreed on the phone.' }
    const base = remakeWith()
    renderSection(
      remakeWith({
        suggestion: {
          kind: 'TECHNICIAN_JUDGES',
          chargeRatePct: null,
          basis: { ...base.suggestion.basis, dentistChoice: 'CALL_ME', followUp },
        },
        evidence: {
          ...base.evidence,
          dentistDecision: { ...base.evidence.dentistDecision!, choice: 'CALL_ME' },
          followUp,
        },
      }),
    )
    expect(
      screen.getByText(
        'Clearance-related remake; Proceed as is was recorded by M. Ortiz after a call on 18 Dec 2026, 17:04, not by the dentist',
      ),
    ).toBeTruthy()
    const record = screen.getByRole('region', { name: 'Recorded by the lab after a call' })
    expect(within(record).getByText('Agreed on the phone.')).toBeTruthy()
    expect(within(record).getByText('M. Ortiz')).toBeTruthy()
    for (const r of screen.getAllByRole('radio')) {
      expect((r as HTMLInputElement).checked).toBe(false)
    }
  })

  it('a recorded decision shows who and when and that it differs', () => {
    renderSection(
      remakeWith({
        decision: {
          outcome: 'WAIVED_GOODWILL',
          chargeRatePct: null,
          override: true,
          note: 'Long-standing client',
          decidedBy: 'A. Chen',
          decidedAt: AT,
        },
      }),
    )
    expect(screen.queryByRole('button', { name: 'Record decision' })).toBeNull()
    expect(screen.getByText('Waived as goodwill')).toBeTruthy()
    expect(screen.getByText('Long-standing client')).toBeTruthy()
    expect(screen.getByText('Decided by A. Chen at 18 Dec 2026, 17:04')).toBeTruthy()
    expect(screen.getByText('Differs from the suggestion')).toBeTruthy()
  })

  it('shows the evidence with the threshold used and the sent message', () => {
    renderSection(remakeWith())
    const ev = screen.getByRole('region', { name: 'Evidence from the original case' })
    expect(within(ev).getByTestId('viewer').dataset.threshold).toBe('1')
    expect(within(ev).queryByRole('slider')).toBeNull()
    expect(within(ev).getByText('Threshold used')).toBeTruthy()
    expect(within(ev).getByText('1.00 mm')).toBeTruthy()
    expect(within(ev).getByText(/0\.60 mm measured vs 1\.00 mm required/)).toBeTruthy()
    expect(within(ev).getByText('Tooth 36: occlusal clearance')).toBeTruthy()
    expect(within(ev).getByText('a1b2c3d4e5f6').className).toContain('mono')
    expect(within(ev).getByText('Chain verified')).toBeTruthy()
  })

  it('no QC record shows the message and no viewer', () => {
    const base = remakeWith()
    renderSection(
      remakeWith({
        evidence: { ...base.evidence, qcRun: null, findings: [], dentistDecision: null },
      }),
    )
    expect(screen.getByText('No QC record for this case')).toBeTruthy()
    expect(screen.queryByTestId('viewer')).toBeNull()
  })

  it('a broken chain shows the event number with a shape, not colour alone', () => {
    const base = remakeWith()
    renderSection(
      remakeWith({ evidence: { ...base.evidence, chain: { valid: false, brokenAtSeq: 4 } } }),
    )
    const line = screen.getByText(/Chain broken at event #4/)
    expect(line.querySelector('svg')).not.toBeNull()
    expect(screen.queryByText('Chain verified')).toBeNull()
  })

  it('a decision already recorded shows the page notice', async () => {
    renderSection(remakeWith())
    net.next = {
      status: 409,
      body: {
        ...remakeWith(),
        decision: {
          outcome: 'CHARGED_PER_POLICY',
          chargeRatePct: 50,
          override: false,
          note: null,
          decidedBy: 'A. Chen',
          decidedAt: AT,
        },
      },
    }
    fireEvent.click(record())
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Not recorded: a decision on this remake was already recorded',
    )
  })
})
