import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { GuaranteeBadge } from './GuaranteeBadge'

const text = (status: Parameters<typeof GuaranteeBadge>[0]['status']) =>
  renderToStaticMarkup(<GuaranteeBadge status={status} toothFdi={36} />)

describe('GuaranteeBadge', () => {
  it('shows FirstFit Guaranteed when ELIGIBLE', () => {
    expect(text('ELIGIBLE')).toContain('FirstFit Guaranteed')
  })
  it('holds the guarantee while the Rx waits on a technician', () => {
    const html = text('PENDING_RX')
    expect(html).toContain('Clearance guarantee pending Rx confirmation')
    expect(html).not.toContain('FirstFit Guaranteed')
  })
  it('names the tooth when EXCLUDED', () => {
    expect(text('EXCLUDED')).toContain('Excluded: clearance at tooth 36')
  })
  it('shows nothing when NOT_APPLICABLE', () => {
    expect(text('NOT_APPLICABLE')).toBe('')
  })
  it('pairs every state with a shape, not colour alone', () => {
    for (const status of ['ELIGIBLE', 'PENDING_RX', 'EXCLUDED'] as const) {
      expect(text(status)).toMatch(/<svg class="glyph"[^>]*aria-hidden="true"/)
    }
  })

  it('uses short wording and a dash in a table cell', () => {
    const cell = (status: Parameters<typeof GuaranteeBadge>[0]['status']) =>
      renderToStaticMarkup(
        <GuaranteeBadge status={status} toothFdi={36} compact />,
      )
    expect(cell('PENDING_RX')).toContain('>Pending Rx<')
    // The table has the tooth in its own column; the tooltip names it.
    expect(cell('EXCLUDED')).toContain('>Excluded<')
    expect(cell('NOT_APPLICABLE')).toContain('—')
  })

  describe('what the guarantee covers', () => {
    afterEach(cleanup)
    const COVERS =
      'The lab covers a remake caused by insufficient occlusal clearance on tooth 36.'
    const open = (
      status: Parameters<typeof GuaranteeBadge>[0]['status'],
      label: string,
    ) => {
      render(<GuaranteeBadge status={status} toothFdi={36} />)
      return screen.getByText(label)
    }

    it('is described by a tooltip that is hidden until asked for', () => {
      const badge = open('ELIGIBLE', 'FirstFit Guaranteed')
      const tip = document.getElementById(
        badge.getAttribute('aria-describedby') ?? '',
      )
      expect(tip?.getAttribute('role')).toBe('tooltip')
      expect(badge.getAttribute('tabindex')).toBe('0')
      expect(badge.getAttribute('title')).toBeNull()
      expect(screen.queryByRole('tooltip')).toBeNull()
    })
    it('shows on keyboard focus and hides on Escape or blur', () => {
      const badge = open('ELIGIBLE', 'FirstFit Guaranteed')
      fireEvent.focus(badge)
      expect(screen.getByRole('tooltip').textContent).toBe(COVERS)
      fireEvent.keyDown(badge, { key: 'Escape' })
      expect(screen.queryByRole('tooltip')).toBeNull()
      fireEvent.focus(badge)
      fireEvent.blur(badge)
      expect(screen.queryByRole('tooltip')).toBeNull()
    })
    it('shows on hover', () => {
      const badge = open('ELIGIBLE', 'FirstFit Guaranteed')
      fireEvent.mouseEnter(badge)
      expect(screen.getByRole('tooltip').textContent).toBe(COVERS)
      fireEvent.mouseLeave(badge)
      expect(screen.queryByRole('tooltip')).toBeNull()
    })
    it('toggles on tap', () => {
      const badge = open('ELIGIBLE', 'FirstFit Guaranteed')
      fireEvent.click(badge)
      expect(screen.getByRole('tooltip').textContent).toBe(COVERS)
      fireEvent.click(badge)
      expect(screen.queryByRole('tooltip')).toBeNull()
    })
    it('explains the pending clearance guarantee', () => {
      const badge = open('PENDING_RX', 'Clearance guarantee pending Rx confirmation')
      fireEvent.focus(badge)
      expect(screen.getByRole('tooltip').textContent).toBe(
        'The occlusal clearance guarantee starts once a technician confirms the Rx.',
      )
    })
    it('explains the excluded clearance guarantee', () => {
      const badge = open('EXCLUDED', 'Excluded: clearance at tooth 36')
      fireEvent.focus(badge)
      expect(screen.getByRole('tooltip').textContent).toBe(
        "The occlusal clearance guarantee doesn't apply to tooth 36.",
      )
    })
    it('keeps the short pending label and its tooltip in a table cell', () => {
      render(<GuaranteeBadge status="PENDING_RX" toothFdi={36} compact />)
      const badge = screen.getByText('Pending Rx')
      fireEvent.focus(badge)
      expect(screen.getByRole('tooltip').textContent).toContain('clearance guarantee')
    })

    it('renders its tooltip outside any scrolling container, fixed to the viewport', () => {
      const { container } = render(
        <div className="table-scroll" style={{ overflowX: 'auto' }}>
          <GuaranteeBadge status="ELIGIBLE" toothFdi={36} />
        </div>,
      )
      const badge = screen.getByText('FirstFit Guaranteed')
      fireEvent.focus(badge)
      const tip = screen.getByRole('tooltip')
      expect(container.contains(tip)).toBe(false)
      expect(tip.parentElement).toBe(document.body)
      expect(tip.style.position).toBe('fixed')
      expect(badge.getAttribute('aria-describedby')).toBe(tip.id)
    })
    it('closes a floating tooltip when the page scrolls', () => {
      const badge = open('ELIGIBLE', 'FirstFit Guaranteed')
      fireEvent.focus(badge)
      expect(screen.getByRole('tooltip')).toBeTruthy()
      fireEvent.scroll(window)
      expect(screen.queryByRole('tooltip')).toBeNull()
    })
  })
})
