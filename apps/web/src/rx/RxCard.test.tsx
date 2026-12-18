import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { CaseDetail } from '../api'
import { RxCard, type RxCase } from './RxCard'

// api.ts builds its client from window.location, which node has not got.
vi.mock('../api', () => ({
  useConfirmMaterial: () => ({ isPending: false, error: null, mutate: vi.fn() }),
}))

const field = {
  value: null,
  source: 'none',
  evidence_span: null,
  confidence: null,
} as const

function caseWith(
  status: CaseDetail['status'],
  guaranteeStatus: CaseDetail['guaranteeStatus'],
): RxCase {
  return {
    id: 'c1',
    status,
    guaranteeStatus,
    material: 'ZIRCONIA',
    materialSource: 'LLM',
    rx: {
      notes: '#36 FCZ',
      structured: {},
      status: 'DONE',
      mode: 'mock',
      model: 'mock',
      latencyMs: 0,
      confirmedBy: null,
      merge: {
        material: { ...field, value: 'zirconia', source: 'llm' },
        shade: field,
        fdi: field,
        resolved_material: 'zirconia',
        candidate_materials: ['zirconia'],
        issues: [{ type: 'rx_missing', field: 'shade', detail: 'shade not found' }],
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
      'Confirm material',
    )
  })
  it('is offered for a passed case whose guarantee waits on the Rx', () => {
    expect(render(caseWith('QC_PASSED', 'PENDING_RX'))).toContain(
      'Confirm material',
    )
  })
  it.each([
    ['QC_PASSED', 'ELIGIBLE'],
    ['QC_FLAGGED', 'NOT_APPLICABLE'],
    ['QC_RUNNING', 'NOT_APPLICABLE'],
  ] as const)('is not offered for %s with guarantee %s', (status, guarantee) => {
    expect(render(caseWith(status, guarantee))).not.toContain('Confirm material')
  })
})
