import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaseDecision, CaseDetail } from '../api'

const net = vi.hoisted(() => ({
  posts: [] as { path: string; body: unknown }[],
  next: null as { status: number; body: object } | null,
}))
globalThis.fetch = (async (input: Request) => {
  net.posts.push({
    path: `${input.method} ${new URL(input.url).pathname}`,
    body: await input.json(),
  })
  const next = net.next ?? { status: 200, body: { status: 'ON_HOLD' } }
  net.next = null
  return new Response(JSON.stringify(next.body), {
    status: next.status,
    headers: { 'content-type': 'application/json' },
  })
}) as typeof fetch

const { FollowUpForm } = await import('./FollowUpForm')
const { CaseNoticeBanner, CaseNoticeProvider } = await import('../cases/CaseNotice')

const PROCEED_CONSEQUENCE = 'The clearance guarantee does not apply to tooth 36.'

const calledBack = {
  id: 'dec-1',
  status: 'DECIDED',
  approvalMode: 'AUTO_POLICY',
  policy: null,
  aiDraft: null,
  optionLabels: { rescan: 'Rescan now', proceed: 'Proceed as is', call_me: 'Call me' },
  draftError: null,
  finalMessage: {
    subject: 'Tooth 36: occlusal clearance',
    body: 'The scan shows 0.60 mm.',
    cited_findings: [],
    options: [
      { key: 'rescan', label: 'Rescan now', consequence: 'Date unchanged.' },
      { key: 'proceed', label: 'Proceed as is', consequence: PROCEED_CONSEQUENCE },
      { key: 'call_me', label: 'Call me', consequence: 'We call you today.' },
    ],
  },
  reviewedBy: null,
  tokenExpiresAt: '2026-12-20T10:00:00.000Z',
  choice: 'CALL_ME',
  decidedBy: 'DENTIST',
  decidedAt: '2026-12-19T10:00:00.000Z',
} as CaseDecision

function caseWith(decision: CaseDecision): CaseDetail {
  return {
    id: 'case-1',
    status: 'FOLLOW_UP',
    toothFdi: 36,
    guaranteeStatus: 'NOT_APPLICABLE',
    decision,
  } as CaseDetail
}

function renderForm(c: CaseDetail) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <CaseNoticeProvider>
        <CaseNoticeBanner />
        <FollowUpForm c={c} />
      </CaseNoticeProvider>
    </QueryClientProvider>,
  )
}

const submit = () => screen.getByRole('button', { name: 'Record outcome' })

describe('FollowUpForm', () => {
  beforeEach(() => {
    net.posts = []
    net.next = null
  })
  afterEach(cleanup)

  it('says the note is required and what to write in it', () => {
    renderForm(caseWith(calledBack))
    fireEvent.click(screen.getByRole('radio', { name: 'Proceed as is' }))
    expect((submit() as HTMLButtonElement).disabled).toBe(true)
    const note = screen.getByLabelText('What was agreed') as HTMLTextAreaElement
    expect(note.required).toBe(true)
    // The line is the note's description, so a screen reader hears it too.
    const hint = screen.getByText('Say what was agreed on the call')
    expect(note.getAttribute('aria-describedby')).toBe(hint.id)
  })

  it('the note is required', async () => {
    renderForm(caseWith(calledBack))
    expect(screen.getByText('The dentist asked for a call')).toBeTruthy()
    const rescan = screen.getByRole('radio', { name: 'Dentist will rescan' })
    const proceed = screen.getByRole('radio', { name: 'Proceed as is' })
    expect((rescan as HTMLInputElement).checked).toBe(false)
    expect((proceed as HTMLInputElement).checked).toBe(false)

    fireEvent.click(rescan)
    expect((submit() as HTMLButtonElement).disabled).toBe(true)
    const note = screen.getByLabelText('What was agreed')
    fireEvent.change(note, { target: { value: '   ' } })
    expect((submit() as HTMLButtonElement).disabled).toBe(true)

    fireEvent.change(note, { target: { value: 'Rescan on Thursday' } })
    expect((submit() as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(submit())

    await waitFor(() => expect(net.posts).toHaveLength(1))
    expect(net.posts[0]).toEqual({
      path: 'POST /api/cases/case-1/follow-up',
      body: {
        outcome: 'RESCAN',
        note: 'Rescan on Thursday',
        recordedBy: 'Lab technician',
      },
    })
  })

  it('Proceed shows the guarantee consequence before recording', () => {
    renderForm(caseWith(calledBack))
    expect(screen.queryByText(PROCEED_CONSEQUENCE)).toBeNull()

    fireEvent.click(screen.getByRole('radio', { name: 'Proceed as is' }))

    expect(screen.getByText(PROCEED_CONSEQUENCE)).toBeTruthy()
    expect(net.posts).toHaveLength(0)
  })

  it('an expired link says the link ran out', () => {
    renderForm(
      caseWith({
        ...calledBack,
        status: 'EXPIRED',
        choice: null,
        decidedBy: null,
        decidedAt: null,
      }),
    )
    expect(screen.getByText('The link ran out unanswered')).toBeTruthy()
    expect(screen.queryByText('The dentist asked for a call')).toBeNull()
  })

  it('a 409 shows the current status', async () => {
    net.next = {
      status: 409,
      body: {
        message: 'This case is no longer waiting for a follow-up.',
        status: 'READY_FOR_DESIGN',
      },
    }
    renderForm(caseWith(calledBack))
    fireEvent.click(screen.getByRole('radio', { name: 'Dentist will rescan' }))
    fireEvent.change(screen.getByLabelText('What was agreed'), {
      target: { value: 'Rescan' },
    })
    fireEvent.click(submit())

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Not recorded: the case is now Ready for design.')
  })
})
