import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaseDecision, CaseDetail } from '../api'

const net = vi.hoisted(() => ({ posts: [] as string[] }))
globalThis.fetch = (async (input: Request) => {
  net.posts.push(`${input.method} ${new URL(input.url).pathname}`)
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
})
