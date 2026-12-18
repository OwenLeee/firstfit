import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaseDetail } from '../api'
import { DraftEditsProvider } from '../decisions/DraftEditsProvider'
import { useReportDraftEdited } from '../decisions/draft-edits'

const net = vi.hoisted(() => ({
  posts: [] as string[],
  reply: { status: 200, body: {} as object },
}))
globalThis.fetch = (async (input: Request) => {
  net.posts.push(`${input.method} ${new URL(input.url).pathname}`)
  return new Response(JSON.stringify(net.reply.body), {
    status: net.reply.status,
    headers: { 'content-type': 'application/json' },
  })
}) as typeof fetch

const { RxCard } = await import('./RxCard')
type RxCase = Parameters<typeof RxCard>[0]['c']

const none = {
  value: null,
  source: 'none',
  evidence_span: null,
  confidence: null,
} as const

/** A case whose form and notes disagree on the material. */
function conflictCase(
  status: CaseDetail['status'],
  over: Partial<NonNullable<RxCase['rx']>> = {},
): RxCase {
  return {
    id: 'case-1',
    status,
    guaranteeStatus: 'NOT_APPLICABLE',
    material: null,
    materialSource: null,
    rx: {
      notes: '#36 emax crown, A2',
      structured: { material: 'zirconia' },
      status: 'DONE',
      mode: 'mock',
      model: 'mock',
      latencyMs: 0,
      confirmedBy: null,
      materialMentions: [
        {
          material: 'lithium_disilicate',
          materialName: 'lithium disilicate (e.max)',
          text: 'emax',
          start: 4,
          end: 8,
        },
      ],
      merge: {
        material: none,
        shade: none,
        fdi: none,
        resolved_material: null,
        candidate_materials: ['zirconia', 'lithium_disilicate'],
        issues: [
          {
            type: 'rx_conflict',
            field: 'material',
            detail: "structured material 'zirconia' differs from notes",
          },
        ],
      },
      ...over,
    },
  }
}

function ReportEdited() {
  useReportDraftEdited(true)
  return null
}

function renderCard(c: RxCase, { draftEdited = false } = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={client}>
      <DraftEditsProvider>
        {draftEdited && <ReportEdited />}
        <RxCard c={c} />
      </DraftEditsProvider>
    </QueryClientProvider>,
  )
}

const RECORD_ONLY =
  'Recorded for the lab; the message already sent to the dentist is not changed.'

function choose(label: string) {
  fireEvent.change(screen.getByRole('combobox'), { target: { value: label } })
}

describe('RxCard material confirm while the case waits', () => {
  beforeEach(() => {
    net.posts = []
    net.reply = {
      status: 200,
      body: { status: 'PENDING_REVIEW', material: 'ZIRCONIA', thresholdMm: 1 },
    }
  })

  it.each(['PENDING_REVIEW', 'AWAITING_DECISION', 'ON_HOLD'] as const)(
    'offers the select in %s',
    (status) => {
      renderCard(conflictCase(status))
      expect(screen.getByRole('combobox')).toBeTruthy()
      expect(
        screen.getByRole('button', { name: 'Confirm material' }),
      ).toBeTruthy()
    },
  )

  it.each(['AWAITING_DECISION', 'ON_HOLD'] as const)(
    'says in %s that the sent message is not changed',
    (status) => {
      renderCard(conflictCase(status))
      expect(screen.getByText(RECORD_ONLY)).toBeTruthy()
    },
  )

  it('has no such note in PENDING_REVIEW', () => {
    renderCard(conflictCase('PENDING_REVIEW'))
    expect(screen.queryByText(RECORD_ONLY)).toBeNull()
  })

  it.each([
    'QC_RUNNING',
    'QC_FLAGGED',
    'FOLLOW_UP',
    'READY_FOR_DESIGN',
    'SHIPPED',
  ] as const)('does not offer it in %s', (status) => {
    renderCard(conflictCase(status))
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Confirm material' })).toBeNull()
  })

  it('does not offer it once the Rx is confirmed', () => {
    renderCard(conflictCase('PENDING_REVIEW', { confirmedBy: 'J. Park' }))
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('shows why the API refused the material, as text', async () => {
    const reason =
      "The scan meets the minimum for lithium disilicate (e.max), so this case can't stay flagged with that material. Check the material with the dentist."
    net.reply = {
      status: 409,
      body: { statusCode: 409, message: reason, error: 'Conflict' },
    }
    renderCard(conflictCase('PENDING_REVIEW'))
    choose('LITHIUM_DISILICATE')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm material' }))

    expect(await screen.findByText(reason)).toBeTruthy()
    expect(screen.queryByText(/HTTP 409/)).toBeNull()
  })

  it('shows that the material is already confirmed', async () => {
    net.reply = {
      status: 409,
      body: {
        statusCode: 409,
        message: 'The material is already confirmed.',
        error: 'Conflict',
      },
    }
    renderCard(conflictCase('AWAITING_DECISION'))
    choose('ZIRCONIA')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm material' }))

    expect(
      await screen.findByText('The material is already confirmed.'),
    ).toBeTruthy()
  })

  describe('in PENDING_REVIEW with unsaved draft edits', () => {
    it('asks before the redraft replaces them, and sends nothing yet', () => {
      renderCard(conflictCase('PENDING_REVIEW'), { draftEdited: true })
      choose('ZIRCONIA')
      fireEvent.click(screen.getByRole('button', { name: 'Confirm material' }))

      expect(
        screen.getByText(
          'Confirming the material redrafts the message. Discard your edits?',
        ),
      ).toBeTruthy()
      expect(net.posts).toEqual([])
    })

    it('keeps the edits when the technician keeps editing', () => {
      renderCard(conflictCase('PENDING_REVIEW'), { draftEdited: true })
      choose('ZIRCONIA')
      fireEvent.click(screen.getByRole('button', { name: 'Confirm material' }))
      fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))

      expect(net.posts).toEqual([])
      expect(
        screen.getByRole('button', { name: 'Confirm material' }),
      ).toBeTruthy()
    })

    it('confirms once the technician discards them', async () => {
      renderCard(conflictCase('PENDING_REVIEW'), { draftEdited: true })
      choose('ZIRCONIA')
      fireEvent.click(screen.getByRole('button', { name: 'Confirm material' }))
      fireEvent.click(
        screen.getByRole('button', { name: 'Discard and confirm' }),
      )

      await vi.waitFor(() =>
        expect(net.posts).toEqual(['POST /api/cases/case-1/rx/confirm']),
      )
    })
  })

  it('confirms straight away without edits', async () => {
    renderCard(conflictCase('PENDING_REVIEW'))
    choose('ZIRCONIA')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm material' }))

    await vi.waitFor(() =>
      expect(net.posts).toEqual(['POST /api/cases/case-1/rx/confirm']),
    )
  })

  it('confirms straight away with edits outside PENDING_REVIEW', async () => {
    renderCard(conflictCase('AWAITING_DECISION'), { draftEdited: true })
    choose('ZIRCONIA')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm material' }))

    await vi.waitFor(() =>
      expect(net.posts).toEqual(['POST /api/cases/case-1/rx/confirm']),
    )
  })
})
