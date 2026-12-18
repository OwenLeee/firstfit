import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render as rtlRender, screen } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { CaseDetail } from '../api'
import { RxCard, type RxCase } from './RxCard'

// api.ts builds its client from window.location, which node has not got.
vi.mock('../api', () => ({
  useConfirmRx: () => ({ isPending: false, error: null, mutate: vi.fn() }),
}))

const field = {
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

function caseWith(
  status: CaseDetail['status'],
  guaranteeStatus: CaseDetail['guaranteeStatus'],
): RxCase {
  return {
    id: 'c1',
    status,
    guaranteeStatus,
    toothFdi: 36,
    material: 'ZIRCONIA',
    materialName: 'Zirconia',
    materialSource: 'LLM',
    events: [],
    rx: {
      notes: '#36 FCZ',
      structured: {},
      status: 'DONE',
      mode: 'mock',
      model: 'mock',
      latencyMs: 0,
      confirmedBy: null,
      confirmedFields: null,
      // As the API asks: in Rx review the material too.
      confirmFields: status === 'RX_REVIEW' ? ['material', 'shade'] : ['shade'],
      shadeMaxLength: 16,
      materialNames: MATERIAL_NAMES,
      mergedMaterialName: 'Zirconia',
      materialMentions: [
        {
          material: 'zirconia',
          materialName: 'Zirconia',
          tooltip: 'Full-contour zirconia',
          text: 'FCZ',
          start: 4,
          end: 7,
        },
      ],
      merge: {
        material: { ...field, value: 'zirconia', source: 'llm' },
        shade: field,
        fdi: field,
        resolved_material: 'zirconia',
        candidate_materials: ['zirconia'],
        issues: [
          {
            type: 'rx_missing',
            field: 'shade',
            detail: 'shade not found',
            text: 'No shade was found on the form or in the notes.',
            settled: false,
          },
        ],
      },
    },
  }
}

const render = (c: RxCase) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <RxCard c={c} />
    </QueryClientProvider>,
  )

describe('RxCard confirm action', () => {
  it('is offered in RX_REVIEW', () => {
    expect(render(caseWith('RX_REVIEW', 'NOT_APPLICABLE'))).toContain(
      'Confirm Rx',
    )
  })
  it('is offered for a passed case whose guarantee waits on the Rx', () => {
    expect(render(caseWith('QC_PASSED', 'PENDING_RX'))).toContain(
      'Confirm Rx',
    )
  })
  it.each([
    ['QC_PASSED', 'ELIGIBLE'],
    ['QC_FLAGGED', 'NOT_APPLICABLE'],
    ['QC_RUNNING', 'NOT_APPLICABLE'],
  ] as const)('is not offered for %s with guarantee %s', (status, guarantee) => {
    expect(render(caseWith(status, guarantee))).not.toContain('Confirm Rx')
  })
})

const mention = (
  material: 'zirconia' | 'lithium_disilicate',
  materialName: string,
  tooltip: string,
  text: string,
  start: number,
) => ({ material, materialName, tooltip, text, start, end: start + text.length })

/** A case whose notes name zirconia as "FCZ" and lithium disilicate as "e.max". */
function notesCase(): RxCase {
  const c = caseWith('PENDING_REVIEW', 'NOT_APPLICABLE')
  c.rx = {
    ...c.rx!,
    notes: 'FCZ pls, form says e.max',
    materialMentions: [
      mention('zirconia', 'Zirconia', 'Full-contour zirconia', 'FCZ', 0),
      mention(
        'lithium_disilicate',
        'Lithium disilicate (e.max)',
        'Lithium disilicate (e.max)',
        'e.max',
        19,
      ),
    ],
  }
  return c
}

const renderDom = (c: RxCase) =>
  rtlRender(
    <QueryClientProvider client={new QueryClient()}>
      <RxCard c={c} />
    </QueryClientProvider>,
  )

const markFor = (text: string) =>
  screen.getByText(text, { selector: 'mark' })

describe('RxCard notes', () => {
  it('makes every material mention focusable, described by its tooltip', () => {
    renderDom(notesCase())
    const fcz = markFor('FCZ')
    expect(fcz.tabIndex).toBe(0)
    expect(fcz.getAttribute('title')).toBeNull()
    const tip = document.getElementById(fcz.getAttribute('aria-describedby')!)
    expect(tip?.getAttribute('role')).toBe('tooltip')
    expect(tip?.textContent).toBe('Full-contour zirconia')
    expect(markFor('e.max').getAttribute('aria-describedby')).not.toBe(
      fcz.getAttribute('aria-describedby'),
    )
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('shows the tooltip on keyboard focus and hides it on Escape', () => {
    renderDom(notesCase())
    const fcz = markFor('FCZ')
    fireEvent.focus(fcz)
    expect(screen.getByRole('tooltip').textContent).toBe('Full-contour zirconia')
    fireEvent.keyDown(fcz, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('hides the tooltip when focus leaves', () => {
    renderDom(notesCase())
    const emax = markFor('e.max')
    fireEvent.focus(emax)
    expect(screen.getByRole('tooltip').textContent).toBe(
      'Lithium disilicate (e.max)',
    )
    fireEvent.blur(emax)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('shows the tooltip on hover', () => {
    renderDom(notesCase())
    const fcz = markFor('FCZ')
    fireEvent.mouseEnter(fcz)
    expect(screen.getByRole('tooltip').textContent).toBe('Full-contour zirconia')
    fireEvent.mouseLeave(fcz)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('toggles the tooltip on tap or click', () => {
    renderDom(notesCase())
    const fcz = markFor('FCZ')
    fireEvent.click(fcz)
    expect(screen.getByRole('tooltip').textContent).toBe('Full-contour zirconia')
    fireEvent.click(fcz)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('keeps the tooltip open after a tap, which focuses as it clicks', () => {
    renderDom(notesCase())
    const fcz = markFor('FCZ')
    fireEvent.pointerDown(fcz)
    fireEvent.mouseEnter(fcz)
    fireEvent.focus(fcz)
    fireEvent.click(fcz)
    expect(screen.getByRole('tooltip').textContent).toBe('Full-contour zirconia')

    fireEvent.pointerDown(fcz)
    fireEvent.click(fcz)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it('closes a hover-opened tooltip on Escape anywhere', () => {
    renderDom(notesCase())
    fireEvent.mouseEnter(markFor('FCZ'))
    expect(screen.getByRole('tooltip')).toBeTruthy()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).toBeNull()
  })

  it.each(['Enter', ' '])('toggles the tooltip with %j on a focused mention', (key) => {
    renderDom(notesCase())
    const fcz = markFor('FCZ')
    fireEvent.focus(fcz)
    fireEvent.keyDown(fcz, { key })
    expect(screen.queryByRole('tooltip')).toBeNull()
    fireEvent.keyDown(fcz, { key })
    expect(screen.getByRole('tooltip').textContent).toBe('Full-contour zirconia')
  })

  it('keeps a hover-opened tooltip open when the mouse clicks it', () => {
    renderDom(notesCase())
    const fcz = markFor('FCZ')
    fireEvent.mouseEnter(fcz)
    fireEvent.pointerDown(fcz, { pointerType: 'mouse' })
    fireEvent.focus(fcz)
    fireEvent.click(fcz)
    expect(screen.getByRole('tooltip').textContent).toBe('Full-contour zirconia')
  })

  it('does not carry an open tooltip to another mention when the notes change', () => {
    const { rerender } = renderDom(notesCase())
    fireEvent.mouseEnter(markFor('FCZ'))
    const c = notesCase()
    c.rx = {
      ...c.rx!,
      notes: 'e.max not FCZ',
      materialMentions: [
        mention(
          'lithium_disilicate',
          'Lithium disilicate (e.max)',
          'Lithium disilicate (e.max)',
          'e.max',
          0,
        ),
        mention('zirconia', 'Zirconia', 'Full-contour zirconia', 'FCZ', 10),
      ],
    }
    rerender(
      <QueryClientProvider client={new QueryClient()}>
        <RxCard c={c} />
      </QueryClientProvider>,
    )
    expect(screen.queryByRole('tooltip')?.textContent).not.toBe(
      'Lithium disilicate (e.max)',
    )
  })

  it('highlights the evidence span with no tooltip when no material is named', () => {
    const c = caseWith('PENDING_REVIEW', 'NOT_APPLICABLE')
    c.rx = {
      ...c.rx!,
      notes: '#36 A2',
      materialMentions: [],
      merge: { ...c.rx!.merge, shade: { ...field, value: 'A2', source: 'llm', evidence_span: 'A2' } },
    }
    expect(render(c)).toContain('<mark>A2</mark>')
  })
})
