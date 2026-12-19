import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { CaseSummary } from '../api'
import { StatusStamp } from './StatusStamp'

describe('StatusStamp', () => {
  it('names a known status in words', () => {
    render(<StatusStamp status="QC_FLAGGED" />)
    expect(screen.getByText('QC flagged')).toBeTruthy()
  })

  it('shows a status it does not know as its raw text', () => {
    render(<StatusStamp status={'ARCHIVED_ELSEWHERE' as CaseSummary['status']} />)
    expect(screen.getByText('ARCHIVED_ELSEWHERE')).toBeTruthy()
  })

  it('every status has its own glyph', () => {
    const statuses: CaseSummary['status'][] = [
      'RECEIVED',
      'QC_RUNNING',
      'RX_REVIEW',
      'QC_PASSED',
      'QC_FLAGGED',
      'PENDING_REVIEW',
      'AWAITING_DECISION',
      'ON_HOLD',
      'FOLLOW_UP',
      'READY_FOR_DESIGN',
      'SHIPPED',
      'REMAKE_REVIEW',
      'REMAKE_IN_PROGRESS',
    ]
    const shapes = statuses.map((status) => {
      const { container, unmount } = render(<StatusStamp status={status} />)
      const svg = container.querySelector('svg')
      expect(svg).not.toBeNull()
      const shape = svg!.innerHTML
      unmount()
      return shape
    })
    expect(new Set(shapes).size).toBe(statuses.length)
  })
})
