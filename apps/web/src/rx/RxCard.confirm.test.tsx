import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaseDetail } from '../api'
import { DraftEditsProvider } from '../decisions/DraftEditsProvider'
import { useReportDraftEdited } from '../decisions/draft-edits'

const net = vi.hoisted(() => ({
  posts: [] as string[],
  bodies: [] as unknown[],
  reply: { status: 200, body: {} as object },
}))
globalThis.fetch = (async (input: Request) => {
  net.posts.push(`${input.method} ${new URL(input.url).pathname}`)
  net.bodies.push(await input.clone().json())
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

const MATERIAL_NAMES = {
  ZIRCONIA: 'Zirconia',
  LITHIUM_DISILICATE: 'Lithium disilicate (e.max)',
  PFM: 'PFM',
  FULL_METAL: 'Full-metal',
  OTHER: 'Another material',
}

/** A case whose form and notes disagree on the material. */
function conflictCase(
  status: CaseDetail['status'],
  over: Partial<NonNullable<RxCase['rx']>> = {},
): RxCase {
  return {
    id: 'case-1',
    status,
    guaranteeStatus: 'NOT_APPLICABLE',
    toothFdi: 36,
    material: null,
    materialName: null,
    materialSource: null,
    events: [],
    rx: {
      notes: '#36 emax crown, A2',
      structured: { material: 'zirconia' },
      status: 'DONE',
      mode: 'mock',
      model: 'mock',
      latencyMs: 0,
      confirmedBy: null,
      confirmedFields: null,
      confirmFields: ['material'],
      // Served by the API; deliberately not the API's own cap.
      shadeMaxLength: 12,
      materialNames: MATERIAL_NAMES,
      mergedMaterialName: null,
      materialMentions: [
        {
          material: 'lithium_disilicate',
          materialName: 'Lithium disilicate (e.max)',
          tooltip: 'Lithium disilicate (e.max)',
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
            detail:
              "structured material 'zirconia' differs from notes 'lithium_disilicate'",
            text: 'The form says zirconia but the notes say lithium disilicate (e.max).',
            settled: false,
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

type Status = CaseDetail['status']
type CaseEvent = CaseDetail['events'][0]

/** A case log from status changes and confirms, in order. */
function log(...steps: ([Status, Status] | ['confirm', Status])[]): CaseEvent[] {
  return steps.map(([a, b], i) => ({
    seq: i + 1,
    fromStatus: a === 'confirm' ? b : a,
    toStatus: b,
    actor: a === 'confirm' ? 'J. Park' : 'system',
    // Outside RX_REVIEW a confirm is a same-status rx_confirmed event.
    payload:
      a === 'confirm'
        ? { kind: 'rx_confirmed', material: 'LITHIUM_DISILICATE' }
        : {},
    prevHash: '0'.repeat(64),
    hash: '1'.repeat(64),
    createdAt: `2026-12-17T10:${String(i).padStart(2, '0')}:00.000Z`,
  }))
}

/** A confirm in RX_REVIEW is the QC transition itself, naming the technician. */
function rxReviewConfirm(seq: number, to: Status): CaseEvent {
  return {
    seq,
    fromStatus: 'RX_REVIEW',
    toStatus: to,
    actor: 'J. Park',
    payload: {
      material: 'LITHIUM_DISILICATE',
      confirmed_by: 'J. Park',
      threshold_mm: 1,
      min_clearance_mm: 0.6,
    },
    prevHash: '0'.repeat(64),
    hash: '1'.repeat(64),
    createdAt: '2026-12-17T09:00:00.000Z',
  }
}

/** Histories of a case confirmed by a technician, by where it is now. */
const CONFIRMED_IN: Record<string, () => CaseEvent[]> = {
  AWAITING_DECISION: () =>
    log(['PENDING_REVIEW', 'AWAITING_DECISION'], ['confirm', 'AWAITING_DECISION']),
  ON_HOLD: () =>
    log(
      ['PENDING_REVIEW', 'AWAITING_DECISION'],
      ['AWAITING_DECISION', 'ON_HOLD'],
      ['confirm', 'ON_HOLD'],
    ),
  PENDING_REVIEW: () =>
    log(['QC_FLAGGED', 'PENDING_REVIEW'], ['confirm', 'PENDING_REVIEW']),
}

/**
 * The same case, with the shade missing too, once a technician confirmed the
 * material and the shade; by default the confirm was the last thing that
 * happened in the status it is in now. The API words each settled issue.
 */
function confirmedCase(
  status: Status,
  events: CaseEvent[] = CONFIRMED_IN[status]?.() ?? [],
): RxCase {
  const c = conflictCase(status, {
    confirmedBy: 'J. Park',
    confirmedFields: { material: 'LITHIUM_DISILICATE', shade: 'A2' },
    confirmFields: [],
  })
  c.events = events
  c.material = 'LITHIUM_DISILICATE'
  c.materialName = 'Lithium disilicate (e.max)'
  c.materialSource = 'TECHNICIAN'
  c.rx!.merge.issues = [
    {
      ...c.rx!.merge.issues[0],
      text: 'Confirmed: Lithium disilicate (e.max) · Technician',
      settled: true,
    },
    {
      type: 'rx_missing',
      field: 'shade',
      detail: 'shade not found',
      text: 'Confirmed: shade A2 · Technician',
      settled: true,
    },
  ]
  return c
}

describe('RxCard findings', () => {
  it('reads each issue in plain words, never the engine detail', () => {
    renderCard(conflictCase('PENDING_REVIEW'))
    const items = within(screen.getByRole('list')).getAllByRole('listitem')
    expect(items.map((li) => li.textContent)).toEqual([
      'The form says zirconia but the notes say lithium disilicate (e.max).',
    ])
    expect(items[0].className).toContain('error')
  })

  /** The same conflict once the AI read the material from the notes. */
  function aiReadCase(status: CaseDetail['status']): RxCase {
    const c = conflictCase(status)
    c.rx!.merge.material = {
      value: 'lithium_disilicate',
      source: 'llm',
      evidence_span: 'emax',
      confidence: 0.6,
    }
    c.rx!.merge.candidate_materials = ['full_metal', 'lithium_disilicate']
    c.rx!.mergedMaterialName = 'Lithium disilicate (e.max)'
    return c
  }

  it('shows the material row as the API labels it, even outside the vocabulary', () => {
    const c = aiReadCase('PENDING_REVIEW')
    c.rx!.merge.material = { ...c.rx!.merge.material, value: 'resin_composite' }
    c.rx!.mergedMaterialName = 'Resin composite'
    renderCard(c)
    expect(
      screen.getByText('Material', { selector: 'dt' }).nextElementSibling?.textContent,
    ).toBe('Resin compositeAI')
  })

  it.each([
    ['unconfirmed', () => aiReadCase('PENDING_REVIEW')],
    ['confirmed', () => confirmedCase('AWAITING_DECISION')],
    ['in Rx review', () => aiReadCase('RX_REVIEW')],
  ] as const)(
    'has no field or engine names anywhere on the card when %s',
    (_, make) => {
      const { container } = renderCard(make())
      const options = [...container.querySelectorAll('option')].map(
        (o) => o.textContent,
      )
      const text = [container.textContent, ...options].join(' ')
      expect(text).not.toMatch(/_|\bfdi\b|material:|structured/)
    },
  )

  it('labels the material row and the confirm choices with the capitalised names', () => {
    renderCard(aiReadCase('PENDING_REVIEW'))
    expect(
      screen.getByText('Material', { selector: 'dt' }).nextElementSibling?.textContent,
    ).toBe('Lithium disilicate (e.max)AI')
    expect(
      screen.getAllByRole('option').map((o) => o.textContent),
    ).toEqual(['Select…', 'Lithium disilicate (e.max)', 'Full-metal'])
  })

  it('offers every material by its label when no material is a candidate', () => {
    const c = aiReadCase('RX_REVIEW')
    c.rx!.merge.candidate_materials = []
    renderCard(c)
    const options = screen.getAllByRole('option').map((o) => o.textContent)
    expect(options).toEqual([
      'Select…',
      'Zirconia',
      'Lithium disilicate (e.max)',
      'PFM',
      'Full-metal',
      'Another material',
    ])
    for (const label of options) expect(label).toMatch(/^[^a-z]/)
  })

  it('starts no material label on the card with a lowercase letter', () => {
    const { container } = renderCard(confirmedCase('AWAITING_DECISION'))
    const value = screen.getByText('Material', { selector: 'dt' })
      .nextElementSibling?.firstChild?.textContent
    expect(value).toMatch(/^[^a-z]/)
    // The material issue; tooth and shade read "Confirmed: tooth 36 …".
    const material = container.querySelector('.rx-issues li.resolved')
    expect(material?.textContent).toMatch(/^Confirmed: [^a-z]/)
  })

  it('names a confirmed material the same way in the row and the finding', () => {
    renderCard(confirmedCase('AWAITING_DECISION'))
    expect(
      screen.getByText('Material', { selector: 'dt' }).nextElementSibling?.textContent,
    ).toBe('Lithium disilicate (e.max)Technician')
  })

  it('shows each issue the confirm settled as resolved, in the API words', () => {
    renderCard(confirmedCase('AWAITING_DECISION'))
    const [material, shade] = within(screen.getByRole('list')).getAllByRole(
      'listitem',
    )
    expect(material.textContent).toBe(
      'Confirmed: Lithium disilicate (e.max) · Technician',
    )
    expect(shade.textContent).toBe('Confirmed: shade A2 · Technician')
    for (const li of [material, shade]) {
      expect(li.className).toContain('resolved')
      expect(li.className).not.toContain('error')
    }
  })

  it('shows a confirmed shade and tooth in their rows, as the technician set them', () => {
    const c = confirmedCase('AWAITING_DECISION')
    c.rx!.confirmedFields = { toothFdi: 36, shade: 'A2' }
    renderCard(c)
    const row = (name: string) =>
      screen.getByText(name, { selector: 'dt' }).nextElementSibling?.textContent
    expect(row('Shade')).toBe('A2Technician')
    expect(row('Tooth (FDI)')).toBe('36Technician')
  })
})

const RX_REVIEW_PROMPT = 'Confirm the material to finish QC.'

describe('RxCard in Rx review', () => {
  it('asks once for the material, next to the confirm control', () => {
    renderCard(conflictCase('RX_REVIEW'))
    expect(screen.getAllByText(RX_REVIEW_PROMPT)).toHaveLength(1)
    expect(
      screen.getByRole('button', { name: 'Confirm Rx' }).parentElement,
    ).toBe(screen.getByText(RX_REVIEW_PROMPT).parentElement)
  })

  it.each(['PENDING_REVIEW', 'AWAITING_DECISION', 'QC_PASSED'] as const)(
    'does not ask in %s',
    (status) => {
      renderCard(conflictCase(status))
      expect(screen.queryByText(RX_REVIEW_PROMPT)).toBeNull()
    },
  )
})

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
        screen.getByRole('button', { name: 'Confirm Rx' }),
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

  it.each(['AWAITING_DECISION', 'ON_HOLD'] as const)(
    'keeps saying so in %s after the technician confirms',
    (status) => {
      const { rerender } = renderCard(conflictCase(status))
      expect(screen.getAllByText(RECORD_ONLY)).toHaveLength(1)

      rerender(
        <QueryClientProvider client={new QueryClient()}>
          <DraftEditsProvider>
            <RxCard c={confirmedCase(status)} />
          </DraftEditsProvider>
        </QueryClientProvider>,
      )
      expect(screen.queryByRole('button', { name: 'Confirm Rx' })).toBeNull()
      expect(screen.getAllByText(RECORD_ONLY)).toHaveLength(1)
    },
  )

  it.each([
    [
      'a confirm in PENDING_REVIEW, then the send',
      () =>
        log(
          ['QC_FLAGGED', 'PENDING_REVIEW'],
          ['confirm', 'PENDING_REVIEW'],
          ['PENDING_REVIEW', 'AWAITING_DECISION'],
        ),
    ],
    [
      'a confirm in RX_REVIEW, then a flagged run and the send',
      () => [
        rxReviewConfirm(1, 'QC_FLAGGED'),
        ...log(
          ['QC_FLAGGED', 'PENDING_REVIEW'],
          ['PENDING_REVIEW', 'AWAITING_DECISION'],
        ).map((e) => ({ ...e, seq: e.seq + 1 })),
      ],
    ],
    [
      'a confirm while waiting, then a rescan and a new message sent',
      () =>
        log(
          ['PENDING_REVIEW', 'AWAITING_DECISION'],
          ['confirm', 'AWAITING_DECISION'],
          ['AWAITING_DECISION', 'ON_HOLD'],
          ['ON_HOLD', 'QC_RUNNING'],
          ['QC_RUNNING', 'QC_FLAGGED'],
          ['QC_FLAGGED', 'PENDING_REVIEW'],
          ['PENDING_REVIEW', 'AWAITING_DECISION'],
        ),
    ],
  ])('has no such note after %s (the sent message has the material)', (_, events) => {
    renderCard(confirmedCase('AWAITING_DECISION', events()))
    expect(screen.queryByText(RECORD_ONLY)).toBeNull()
  })

  it('has no such note after a confirm in PENDING_REVIEW', () => {
    renderCard(confirmedCase('PENDING_REVIEW'))
    expect(screen.queryByText(RECORD_ONLY)).toBeNull()
  })

  it('has no such note in PENDING_REVIEW', () => {
    renderCard(conflictCase('PENDING_REVIEW'))
    expect(screen.queryByText(RECORD_ONLY)).toBeNull()
  })

  it.each(['QC_RUNNING', 'QC_FLAGGED', 'SHIPPED'] as const)('does not offer it in %s', (status) => {
    renderCard(conflictCase(status))
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Confirm Rx' })).toBeNull()
  })

  it('does not offer it once the Rx is confirmed', () => {
    // The API asks for no field once the Rx is confirmed.
    renderCard(
      conflictCase('PENDING_REVIEW', { confirmedBy: 'J. Park', confirmFields: [] }),
    )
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
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Rx' }))

    expect(await screen.findByText(reason)).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe(reason)
    expect(screen.queryByText(/HTTP 409/)).toBeNull()
  })

  it('shows that the Rx is already confirmed', async () => {
    net.reply = {
      status: 409,
      body: {
        statusCode: 409,
        message: 'The prescription is already confirmed.',
        error: 'Conflict',
      },
    }
    renderCard(conflictCase('AWAITING_DECISION'))
    choose('ZIRCONIA')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Rx' }))

    expect(
      await screen.findByText('The prescription is already confirmed.'),
    ).toBeTruthy()
  })

  describe('in PENDING_REVIEW with unsaved draft edits', () => {
    it('asks before the redraft replaces them, and sends nothing yet', () => {
      renderCard(conflictCase('PENDING_REVIEW'), { draftEdited: true })
      choose('ZIRCONIA')
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Rx' }))

      expect(
        screen.getByText(
          'Confirming the Rx redrafts the message. Discard your edits?',
        ),
      ).toBeTruthy()
      expect(net.posts).toEqual([])
    })

    it('keeps the edits when the technician keeps editing', () => {
      renderCard(conflictCase('PENDING_REVIEW'), { draftEdited: true })
      choose('ZIRCONIA')
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Rx' }))
      fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))

      expect(net.posts).toEqual([])
      expect(
        screen.getByRole('button', { name: 'Confirm Rx' }),
      ).toBeTruthy()
    })

    it('moves focus into the question and back to Confirm Rx on Escape', () => {
      renderCard(conflictCase('PENDING_REVIEW'), { draftEdited: true })
      choose('ZIRCONIA')
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Rx' }))
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Keep editing' }),
      )

      fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
      expect(screen.queryByRole('alertdialog')).toBeNull()
      expect(net.posts).toEqual([])
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Confirm Rx' }),
      )
    })

    it('returns focus to Confirm Rx after keeping the edits', () => {
      renderCard(conflictCase('PENDING_REVIEW'), { draftEdited: true })
      choose('ZIRCONIA')
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Rx' }))
      fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Confirm Rx' }),
      )
    })

    it('confirms once the technician discards them', async () => {
      renderCard(conflictCase('PENDING_REVIEW'), { draftEdited: true })
      choose('ZIRCONIA')
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Rx' }))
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
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Rx' }))

    await vi.waitFor(() =>
      expect(net.posts).toEqual(['POST /api/cases/case-1/rx/confirm']),
    )
  })

  it('confirms straight away with edits outside PENDING_REVIEW', async () => {
    renderCard(conflictCase('AWAITING_DECISION'), { draftEdited: true })
    choose('ZIRCONIA')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Rx' }))

    await vi.waitFor(() =>
      expect(net.posts).toEqual(['POST /api/cases/case-1/rx/confirm']),
    )
  })
})

describe('RxCard confirm of every open field', () => {
  beforeEach(() => {
    net.posts = []
    net.bodies = []
    net.reply = {
      status: 200,
      body: { status: 'QC_PASSED', material: 'ZIRCONIA', thresholdMm: 1 },
    }
  })

  /** A passed case waiting on the Rx, with open questions on `fields`. */
  function pendingCase(
    confirmFields: NonNullable<RxCase['rx']>['confirmFields'],
    status: Status = 'QC_PASSED',
  ): RxCase {
    const c = conflictCase(status, { confirmFields })
    c.guaranteeStatus = 'PENDING_RX'
    return c
  }

  const TOOTH_LABEL = 'Confirm tooth 36 (the scanned tooth)'
  const TOOTH_HINT =
    'If the dentist meant another tooth, check with the dentist; the guarantee stays pending.'
  const toothBox = () => screen.getByRole('checkbox', { name: TOOTH_LABEL })
  const shadeInput = () => screen.getByRole('textbox', { name: 'Shade' })
  const confirmButton = () => screen.getByRole('button', { name: 'Confirm Rx' })

  it('offers the scanned tooth only, with the hint, when only the tooth is open', () => {
    renderCard(pendingCase(['fdi']))
    expect(toothBox()).toHaveProperty('checked', false)
    expect(screen.getByText(TOOTH_HINT)).toBeTruthy()
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getAllByRole('button')).toEqual([confirmButton()])
  })

  it('names the case tooth, whichever it is', () => {
    const c = pendingCase(['fdi'])
    c.toothFdi = 46
    renderCard(c)
    expect(
      screen.getByRole('checkbox', {
        name: 'Confirm tooth 46 (the scanned tooth)',
      }),
    ).toBeTruthy()
  })

  it('sends the case tooth alone once ticked', async () => {
    renderCard(pendingCase(['fdi']))
    expect(confirmButton()).toHaveProperty('disabled', true)
    fireEvent.click(toothBox())
    fireEvent.click(confirmButton())

    await vi.waitFor(() =>
      expect(net.bodies).toEqual([
        { toothFdi: 36, confirmedBy: 'Lab technician' },
      ]),
    )
  })

  it('shows only a shade input when only the shade is open, and sends it trimmed', async () => {
    renderCard(pendingCase(['shade']))
    expect(screen.queryByRole('combobox')).toBeNull()
    fireEvent.change(shadeInput(), { target: { value: '   ' } })
    expect(confirmButton()).toHaveProperty('disabled', true)
    fireEvent.change(shadeInput(), { target: { value: ' A2 ' } })
    fireEvent.click(confirmButton())

    await vi.waitFor(() =>
      expect(net.bodies).toEqual([{ shade: 'A2', confirmedBy: 'Lab technician' }]),
    )
  })

  it('caps the shade at the length the API takes', () => {
    renderCard(pendingCase(['shade']))
    expect(shadeInput()).toHaveProperty('maxLength', 12)
  })

  it('sends whichever open fields are filled, leaving the rest open', async () => {
    renderCard(pendingCase(['material', 'fdi', 'shade'], 'PENDING_REVIEW'))
    expect(confirmButton()).toHaveProperty('disabled', true)
    fireEvent.change(shadeInput(), { target: { value: 'A3' } })
    expect(confirmButton()).toHaveProperty('disabled', false)
    fireEvent.click(confirmButton())

    await vi.waitFor(() =>
      expect(net.bodies).toEqual([{ shade: 'A3', confirmedBy: 'Lab technician' }]),
    )
  })

  it('sends every field filled together', async () => {
    renderCard(pendingCase(['material', 'fdi', 'shade'], 'PENDING_REVIEW'))
    fireEvent.change(screen.getByRole('combobox', { name: 'Material' }), {
      target: { value: 'ZIRCONIA' },
    })
    fireEvent.click(toothBox())
    fireEvent.change(shadeInput(), { target: { value: 'A3' } })
    fireEvent.click(confirmButton())

    await vi.waitFor(() =>
      expect(net.bodies).toEqual([
        {
          material: 'ZIRCONIA',
          toothFdi: 36,
          shade: 'A3',
          confirmedBy: 'Lab technician',
        },
      ]),
    )
  })

  it('in Rx review needs the material; the other fields are optional', async () => {
    renderCard(conflictCase('RX_REVIEW', { confirmFields: ['material', 'shade'] }))
    fireEvent.change(shadeInput(), { target: { value: 'A3' } })
    expect(confirmButton()).toHaveProperty('disabled', true)
    fireEvent.change(screen.getByRole('combobox', { name: 'Material' }), {
      target: { value: 'ZIRCONIA' },
    })
    fireEvent.change(shadeInput(), { target: { value: '' } })
    fireEvent.click(confirmButton())

    await vi.waitFor(() =>
      expect(net.bodies).toEqual([
        { material: 'ZIRCONIA', confirmedBy: 'Lab technician' },
      ]),
    )
  })

  it('shows why the API refused the fields (400), as text', async () => {
    const reason =
      'The confirm must give the shade: the prescription has an open question about it.'
    net.reply = {
      status: 400,
      body: { statusCode: 400, message: reason, error: 'Bad Request' },
    }
    renderCard(pendingCase(['fdi']))
    fireEvent.click(toothBox())
    fireEvent.click(confirmButton())

    expect(await screen.findByText(reason)).toBeTruthy()
    expect(screen.queryByText(/HTTP 400/)).toBeNull()
  })

  it('asks for the material in Rx review when only the material is open', () => {
    renderCard(conflictCase('RX_REVIEW'))
    expect(screen.getByText('Confirm the material to finish QC.')).toBeTruthy()
  })

  it('asks for the material in Rx review when more than the material is open', () => {
    renderCard(conflictCase('RX_REVIEW', { confirmFields: ['material', 'shade'] }))
    expect(screen.getAllByText('Confirm the material to finish QC.')).toHaveLength(1)
  })

  it('does not offer a confirm while the case waits with nothing open', () => {
    renderCard(conflictCase('PENDING_REVIEW', { confirmFields: [] }))
    expect(screen.queryByRole('button', { name: 'Confirm Rx' })).toBeNull()
  })

  it('keeps the record-only note after a tooth-only confirm', () => {
    const c = conflictCase('AWAITING_DECISION', {
      confirmedBy: 'J. Park',
      confirmedFields: { toothFdi: 36 },
      confirmFields: [],
    })
    c.events = CONFIRMED_IN.AWAITING_DECISION()
    renderCard(c)
    expect(screen.getAllByText(RECORD_ONLY)).toHaveLength(1)
  })

  it('shows the record-only note once after a partial confirm, with fields still open', () => {
    const c = conflictCase('AWAITING_DECISION', {
      confirmedBy: 'J. Park',
      confirmedFields: { toothFdi: 36 },
      confirmFields: ['shade'],
    })
    c.events = CONFIRMED_IN.AWAITING_DECISION()
    renderCard(c)
    expect(shadeInput()).toBeTruthy()
    expect(screen.getAllByText(RECORD_ONLY)).toHaveLength(1)
  })
})

describe.each(['READY_FOR_DESIGN', 'FOLLOW_UP'] as const)(
  'RxCard once the dentist has answered (%s)',
  (status) => {
    beforeEach(() => {
      net.posts = []
      net.bodies = []
      net.reply = {
        status: 200,
        body: { status, material: 'LITHIUM_DISILICATE', thresholdMm: 1 },
      }
    })

    /** The message went out, then the dentist's answer moved the case on. */
    const answered = () =>
      log(['PENDING_REVIEW', 'AWAITING_DECISION'], ['AWAITING_DECISION', status])

    function openCase(
      confirmFields: NonNullable<RxCase['rx']>['confirmFields'] = ['material'],
      events: CaseEvent[] = answered(),
    ): RxCase {
      const c = conflictCase(status, { confirmFields })
      c.events = events
      return c
    }

    it.each([
      [['material'], 'Confirm the material before design starts.'],
      [['fdi'], 'Confirm the tooth before design starts.'],
      [['shade'], 'Confirm the shade before design starts.'],
      [['material', 'shade'], 'Confirm the material and shade before design starts.'],
      [['fdi', 'shade'], 'Confirm the tooth and shade before design starts.'],
      [
        ['material', 'fdi', 'shade'],
        'Confirm the material, tooth and shade before design starts.',
      ],
    ] as const)('with %o open asks in one line: %s', (open, line) => {
      renderCard(openCase([...open]))
      expect(screen.getAllByText(line)).toHaveLength(1)
      expect(screen.getAllByText(/before design starts\./)).toHaveLength(1)
      expect(screen.getByRole('button', { name: 'Confirm Rx' })).toBeTruthy()
    })

    it('does not ask once nothing is open', () => {
      renderCard(openCase([]))
      expect(screen.queryByText(/before design starts/)).toBeNull()
      expect(screen.queryByRole('button', { name: 'Confirm Rx' })).toBeNull()
    })

    it('offers the material select and sends the confirm', async () => {
      renderCard(openCase())
      choose('LITHIUM_DISILICATE')
      fireEvent.click(screen.getByRole('button', { name: 'Confirm Rx' }))

      await vi.waitFor(() =>
        expect(net.bodies).toEqual([
          { material: 'LITHIUM_DISILICATE', confirmedBy: 'Lab technician' },
        ]),
      )
      expect(net.posts).toEqual(['POST /api/cases/case-1/rx/confirm'])
    })

    it('offers inputs only for the open fields', () => {
      renderCard(openCase(['fdi', 'shade']))
      expect(screen.queryByRole('combobox')).toBeNull()
      expect(
        screen.getByRole('checkbox', { name: 'Confirm tooth 36 (the scanned tooth)' }),
      ).toBeTruthy()
      expect(screen.getByRole('textbox', { name: 'Shade' })).toBeTruthy()
    })

    it('says the message sent to the dentist is not changed', () => {
      renderCard(openCase())
      expect(screen.getAllByText(RECORD_ONLY)).toHaveLength(1)
    })

    it('keeps saying so after the confirm', () => {
      const events = [...answered(), ...log(['confirm', status])].map((e, i) => ({
        ...e,
        seq: i + 1,
      }))
      renderCard(confirmedCase(status, events))
      expect(screen.queryByRole('button', { name: 'Confirm Rx' })).toBeNull()
      expect(screen.queryByText(/before design starts/)).toBeNull()
      expect(screen.getAllByText(RECORD_ONLY)).toHaveLength(1)
    })

    it('has no such note when no message was sent', () => {
      renderCard(openCase(['material'], log(['QC_PASSED', status])))
      expect(screen.getByRole('button', { name: 'Confirm Rx' })).toBeTruthy()
      expect(screen.queryByText(RECORD_ONLY)).toBeNull()
    })
  },
)

describe('RxCard design prompt elsewhere', () => {
  it.each(['RX_REVIEW', 'PENDING_REVIEW', 'AWAITING_DECISION', 'ON_HOLD'] as const)(
    'is not shown in %s',
    (status) => {
      renderCard(conflictCase(status))
      expect(screen.queryByText(/before design starts/)).toBeNull()
    },
  )
})
