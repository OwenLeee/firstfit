import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaseDecision, CaseDetail } from '../api'

const net = vi.hoisted(() => ({
  posts: [] as string[],
  // A one-off reply for the next request, e.g. an API refusal.
  next: null as { status: number; body: object } | null,
}))
globalThis.fetch = (async (input: Request) => {
  net.posts.push(`${input.method} ${new URL(input.url).pathname}`)
  const next = net.next
  net.next = null
  if (next) {
    return new Response(JSON.stringify(next.body), {
      status: next.status,
      headers: { 'content-type': 'application/json' },
    })
  }
  return new Response(
    JSON.stringify({
      dentistUrl: 'https://lab.test/d/new-token',
      expiresAt: '2030-01-01T00:00:00.000Z',
    }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  )
}) as typeof fetch

const { DecisionPanel } = await import('./DecisionPanel')

const sent = {
  id: 'dec-1',
  status: 'SENT',
  approvalMode: 'TECHNICIAN',
  policy: null,
  aiDraft: null,
  optionLabels: { rescan: 'Rescan now', proceed: 'Proceed as is', call_me: 'Call me' },
  draftError: null,
  finalMessage: null,
  reviewedBy: 'Lab technician',
  tokenExpiresAt: null,
  choice: null,
  decidedBy: null,
  decidedAt: null,
} as CaseDecision

function caseWith(over: Partial<CaseDetail>): CaseDetail {
  return {
    id: 'case-1',
    status: 'AWAITING_DECISION',
    toothFdi: 36,
    guaranteeStatus: 'NOT_APPLICABLE',
    minClearanceMm: 0.31,
    decision: sent,
    ...over,
  } as CaseDetail
}

function renderPanel(c: CaseDetail) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <DecisionPanel c={c} />
    </QueryClientProvider>,
  )
}

describe('DecisionPanel dentist link', () => {
  const writeText = vi.fn(async () => {})
  beforeEach(() => {
    net.posts = []
    net.next = null
    writeText.mockClear()
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
  })
  afterEach(() => vi.restoreAllMocks())

  it('issues a link into the panel without opening a window', async () => {
    const open = vi.spyOn(window, 'open')
    renderPanel(caseWith({}))
    expect(
      screen.getByText('Each click creates a new link; older links stop working.'),
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Issue new dentist link' }))
    const open_ = await screen.findByRole('link', { name: 'Open link' })
    expect(open_.getAttribute('href')).toBe('https://lab.test/d/new-token')
    expect(open_.getAttribute('target')).toBe('_blank')
    expect(open_.getAttribute('rel')).toContain('noopener')
    expect(open).not.toHaveBeenCalled()
    expect(net.posts).toEqual(['POST /api/cases/case-1/decision-request/link'])
  })

  it('copies the link and says so', async () => {
    renderPanel(caseWith({}))
    fireEvent.click(screen.getByRole('button', { name: 'Issue new dentist link' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Copy' }))
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith('https://lab.test/d/new-token'),
    )
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy()
  })

  it('shows why the API refused a new link, in plain words', async () => {
    net.next = {
      status: 409,
      body: {
        statusCode: 409,
        message: 'The dentist link has already expired',
        error: 'Conflict',
      },
    }
    renderPanel(caseWith({}))
    fireEvent.click(screen.getByRole('button', { name: 'Issue new dentist link' }))
    expect(
      await screen.findByText('The dentist link has already expired'),
    ).toBeTruthy()
    expect(screen.queryByText(/Creating the dentist link failed/)).toBeNull()
    expect(screen.queryByRole('link', { name: 'Open link' })).toBeNull()
  })
})

const draft = {
  subject: 'Margin check',
  body: 'Please review the margin.',
  cited_findings: [],
  options: [
    { key: 'rescan', label: 'Rescan', consequence: 'New scan' },
    { key: 'proceed', label: 'Proceed', consequence: 'As is' },
    { key: 'call_me', label: 'Call me', consequence: 'We talk' },
  ],
}

const withStatus = (status: CaseDecision['status']) =>
  ({
    ...sent,
    status,
    aiDraft:
      status === 'DRAFT_READY'
        ? { source: 'template', draft, guardrail: { passed: true, violations: [] } }
        : null,
  }) as CaseDecision

function renderIn(client: QueryClient, c: CaseDetail) {
  return (
    <QueryClientProvider client={client}>
      <DecisionPanel c={c} />
    </QueryClientProvider>
  )
}

describe('DecisionPanel redraft time', () => {
  afterEach(() => vi.useRealTimers())

  it('shows when a redraft finished, even if the text is the same', () => {
    vi.useFakeTimers()
    const client = new QueryClient()
    const at = (s: CaseDecision['status']) =>
      renderIn(client, caseWith({ status: 'PENDING_REVIEW', decision: withStatus(s) }))
    vi.setSystemTime(new Date('2026-03-04T09:00:00'))
    const view = render(at('DRAFT_READY'))
    expect(screen.queryByText(/Redrafted at/)).toBeNull()

    view.rerender(at('DRAFTING'))
    vi.setSystemTime(new Date('2026-03-04T09:15:42'))
    view.rerender(at('DRAFT_READY'))
    expect(screen.getByText('Redrafted at 09:15:42')).toBeTruthy()
  })

  it('does not call the first draft a redraft', () => {
    const client = new QueryClient()
    const at = (s: CaseDecision['status']) =>
      renderIn(client, caseWith({ status: 'PENDING_REVIEW', decision: withStatus(s) }))
    const view = render(at('DRAFTING'))
    view.rerender(at('DRAFT_READY'))
    expect(screen.queryByText(/Redrafted at/)).toBeNull()
  })
})

describe('DecisionPanel rescan outcome', () => {
  const decided = (choice: CaseDecision['choice']) =>
    ({
      ...sent,
      status: 'DECIDED',
      choice,
      decidedBy: 'DENTIST',
      decidedAt: '2026-03-04T09:00:00.000Z',
    }) as CaseDecision

  it('says the rescan resolved the case, with the latest clearance', () => {
    renderPanel(
      caseWith({ status: 'QC_PASSED', minClearanceMm: 0.8, decision: decided('RESCAN') }),
    )
    expect(screen.getByText('Resolved by rescan, 0.80 mm')).toBeTruthy()
  })

  it('puts the resolution above the old message, which is collapsed', () => {
    renderPanel(
      caseWith({
        status: 'QC_PASSED',
        minClearanceMm: 0.8,
        decision: {
          ...decided('RESCAN'),
          finalMessage: draft,
        } as CaseDecision,
      }),
    )
    const resolved = screen.getByText('Resolved by rescan, 0.80 mm')
    const details = screen.getByText('Earlier message to the dentist').closest('details')
    expect(details).toBeTruthy()
    expect(details?.open).toBe(false)
    expect(details?.querySelector('blockquote.sent-message')).toBeTruthy()
    expect(
      resolved.compareDocumentPosition(details as Node) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('does not say it before QC passes or after another choice', () => {
    renderPanel(
      caseWith({ status: 'ON_HOLD', decision: decided('RESCAN') }),
    )
    expect(screen.queryByText(/Resolved by rescan/)).toBeNull()
    cleanup()
    renderPanel(caseWith({ status: 'QC_PASSED', decision: decided('PROCEED') }))
    expect(screen.queryByText(/Resolved by rescan/)).toBeNull()
  })
})
