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
})
