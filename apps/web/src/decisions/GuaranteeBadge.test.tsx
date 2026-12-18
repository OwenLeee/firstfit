import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GuaranteeBadge } from './GuaranteeBadge'

const text = (status: Parameters<typeof GuaranteeBadge>[0]['status']) =>
  renderToStaticMarkup(<GuaranteeBadge status={status} toothFdi={36} />)

describe('GuaranteeBadge', () => {
  it('shows FirstFit Guaranteed when ELIGIBLE', () => {
    expect(text('ELIGIBLE')).toContain('FirstFit Guaranteed')
  })
  it('holds the guarantee while the Rx waits on a technician', () => {
    const html = text('PENDING_RX')
    expect(html).toContain('Guarantee pending Rx confirmation')
    expect(html).not.toContain('FirstFit Guaranteed')
  })
  it('names the tooth when EXCLUDED', () => {
    expect(text('EXCLUDED')).toContain('Not covered: clearance at tooth 36')
  })
  it('shows nothing when NOT_APPLICABLE', () => {
    expect(text('NOT_APPLICABLE')).toBe('')
  })
  it('uses short wording and a dash in a table cell', () => {
    const cell = (status: Parameters<typeof GuaranteeBadge>[0]['status']) =>
      renderToStaticMarkup(
        <GuaranteeBadge status={status} toothFdi={36} compact />,
      )
    expect(cell('PENDING_RX')).toContain('>Pending Rx confirmation<')
    expect(cell('NOT_APPLICABLE')).toContain('—')
  })
})
