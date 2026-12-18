import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaseDecision, DecisionDraft } from '../api'

const mutate = vi.fn()
vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  useRedraft: () => ({ mutate, isPending: false, error: null }),
}))

const { ReviewEditor } = await import('./ReviewEditor')
const { DraftEditsProvider } = await import('./DraftEditsProvider')
const { useDraftEdited } = await import('./draft-edits')

const draft: DecisionDraft = {
  subject: 'Margin check',
  body: 'Please review the margin.',
  cited_findings: [],
  options: [
    { key: 'rescan', label: 'Rescan', consequence: 'New scan' },
    { key: 'proceed', label: 'Proceed', consequence: 'As is' },
    { key: 'call_me', label: 'Call me', consequence: 'We talk' },
  ],
}

const decision = {
  aiDraft: {
    source: 'llm',
    draft,
    guardrail: { passed: true, violations: [] },
  },
} as unknown as CaseDecision

const send = { mutate: vi.fn(), isPending: false, error: null } as never

function setup() {
  render(<ReviewEditor caseId="c1" decision={decision} send={send} />)
}

const edit = () =>
  fireEvent.change(screen.getByLabelText('Subject'), {
    target: { value: 'Changed subject' },
  })

describe('ReviewEditor redraft', () => {
  beforeEach(() => mutate.mockClear())

  it('redrafts immediately when nothing was edited', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'Redraft' }))
    expect(mutate).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Redraft and discard your edits?')).toBeNull()
  })

  it('asks first after an edit and does not redraft yet', () => {
    setup()
    edit()
    fireEvent.click(screen.getByRole('button', { name: 'Redraft' }))
    expect(screen.getByText('Redraft and discard your edits?')).toBeTruthy()
    expect(mutate).not.toHaveBeenCalled()
  })

  it('keeps the edits when the technician keeps editing', () => {
    setup()
    edit()
    fireEvent.click(screen.getByRole('button', { name: 'Redraft' }))
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(mutate).not.toHaveBeenCalled()
    expect(screen.queryByText('Redraft and discard your edits?')).toBeNull()
    expect((screen.getByLabelText('Subject') as HTMLInputElement).value).toBe(
      'Changed subject',
    )
  })

  it('disables Send while the discard confirm shows, and re-enables after', () => {
    setup()
    edit()
    const sendButton = () =>
      screen.getByRole('button', { name: 'Send to dentist' }) as HTMLButtonElement
    fireEvent.click(screen.getByRole('button', { name: 'Redraft' }))
    expect(sendButton().disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(sendButton().disabled).toBe(false)
  })

  it('names the discard confirm and keeps it off the send row', () => {
    setup()
    edit()
    fireEvent.click(screen.getByRole('button', { name: 'Redraft' }))
    const dialog = screen.getByRole('alertdialog', {
      name: 'Redraft and discard your edits?',
    })
    const sendButton = screen.getByRole('button', { name: 'Send to dentist' })
    expect(dialog.contains(sendButton)).toBe(false)
    expect(sendButton.closest('.actions')?.contains(dialog)).toBe(false)
  })

  it('redrafts once after the technician confirms', () => {
    setup()
    edit()
    fireEvent.click(screen.getByRole('button', { name: 'Redraft' }))
    fireEvent.click(screen.getByRole('button', { name: 'Discard and redraft' }))
    expect(mutate).toHaveBeenCalledTimes(1)
  })
})

describe('ReviewEditor options', () => {
  it('names each option for the technician instead of its key', () => {
    setup()
    for (const name of ['Rescan', 'Proceed', 'Call me']) {
      expect(screen.getByText(name, { selector: '.option-name' })).toBeTruthy()
    }
    expect(screen.queryByText('call_me')).toBeNull()
    expect(screen.queryByText('rescan', { selector: 'code' })).toBeNull()
  })

  it('edits a consequence in a textarea', () => {
    setup()
    const field = screen.getByLabelText('Rescan consequence')
    expect(field.tagName).toBe('TEXTAREA')
    fireEvent.change(field, { target: { value: 'A much longer consequence' } })
    expect((field as HTMLTextAreaElement).value).toBe(
      'A much longer consequence',
    )
  })
})

describe('ReviewEditor unsaved edits', () => {
  function Probe() {
    return <p>{useDraftEdited() ? 'edits pending' : 'no edits'}</p>
  }

  it('tells the rest of the page while the draft has unsaved edits', () => {
    const view = render(
      <DraftEditsProvider>
        <Probe />
        <ReviewEditor caseId="c1" decision={decision} send={send} />
      </DraftEditsProvider>,
    )
    expect(screen.getByText('no edits')).toBeTruthy()
    edit()
    expect(screen.getByText('edits pending')).toBeTruthy()
    view.unmount()
  })
})
