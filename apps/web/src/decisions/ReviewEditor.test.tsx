import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CaseDecision, DecisionDraft } from '../api'

const mutate = vi.fn()
const redraft = vi.hoisted(() => ({ error: null as Error | null }))
vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  useRedraft: () => ({ mutate, isPending: false, error: redraft.error }),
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

const optionLabels = {
  rescan: 'Rescan now',
  proceed: 'Proceed as is',
  call_me: 'Call me',
}

const decision = {
  aiDraft: {
    source: 'llm',
    draft,
    guardrail: { passed: true, violations: [] },
  },
  optionLabels,
} as unknown as CaseDecision

const sendMutate = vi.fn()
const send = { mutate: sendMutate, isPending: false, error: null } as never

function setup(d: CaseDecision = decision) {
  render(<ReviewEditor caseId="c1" decision={d} send={send} />)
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

  it('moves focus into the discard confirm, to keeping the edits', () => {
    setup()
    edit()
    const opener = screen.getByRole('button', { name: 'Redraft' })
    opener.focus()
    fireEvent.click(opener)
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Keep editing' }),
    )
  })

  it('returns focus to Redraft after keeping the edits', () => {
    setup()
    edit()
    fireEvent.click(screen.getByRole('button', { name: 'Redraft' }))
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Redraft' }),
    )
  })

  it('keeps the edits on Escape and returns focus to Redraft', () => {
    setup()
    edit()
    fireEvent.click(screen.getByRole('button', { name: 'Redraft' }))
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(mutate).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Redraft' }),
    )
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
  it('shows each option by its fixed label, in order, instead of its key', () => {
    setup()
    const names = [...document.querySelectorAll('.option-name')].map(
      (e) => e.textContent,
    )
    expect(names).toEqual(['Rescan now', 'Proceed as is', 'Call me'])
    expect(screen.queryByText('call_me')).toBeNull()
    expect(screen.queryByText('rescan', { selector: 'code' })).toBeNull()
  })

  it('has no field for editing an option label', () => {
    setup()
    expect(screen.queryByLabelText(/label$/)).toBeNull()
    expect(screen.queryByPlaceholderText('Label')).toBeNull()
    expect(document.querySelectorAll('.option-row input')).toHaveLength(0)
  })

  it('sends each option with its fixed label and the edited consequence', () => {
    sendMutate.mockClear()
    setup()
    fireEvent.change(screen.getByLabelText('Call me consequence'), {
      target: { value: 'We call within the hour' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send to dentist' }))
    expect(sendMutate.mock.calls[0]![0].options).toEqual([
      { key: 'rescan', label: 'Rescan now', consequence: 'New scan' },
      { key: 'proceed', label: 'Proceed as is', consequence: 'As is' },
      { key: 'call_me', label: 'Call me', consequence: 'We call within the hour' },
    ])
  })

  it('shows the fixed labels and can send when there is no AI draft', () => {
    setup({ aiDraft: null, optionLabels } as unknown as CaseDecision)
    const names = [...document.querySelectorAll('.option-name')].map(
      (e) => e.textContent,
    )
    expect(names).toEqual(['Rescan now', 'Proceed as is', 'Call me'])
    fireEvent.change(screen.getByLabelText('Subject'), {
      target: { value: 'Tooth 36' },
    })
    fireEvent.change(screen.getByLabelText('Message'), {
      target: { value: 'Please choose.' },
    })
    const sendButton = screen.getByRole('button', {
      name: 'Send to dentist',
    }) as HTMLButtonElement
    expect(sendButton.disabled).toBe(false)
  })

  it('edits a consequence in a textarea', () => {
    setup()
    const field = screen.getByLabelText('Rescan now consequence')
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

describe('ReviewEditor errors', () => {
  afterEach(() => {
    redraft.error = null
  })

  it('announces a failed send', () => {
    const failedSend = {
      mutate: sendMutate,
      isPending: false,
      error: new Error('Sending to the dentist failed: HTTP 500'),
    } as never
    render(<ReviewEditor caseId="c1" decision={decision} send={failedSend} />)
    expect(screen.getByRole('alert').textContent).toBe(
      'Sending to the dentist failed: HTTP 500',
    )
  })

  it('announces a failed redraft', () => {
    redraft.error = new Error('Redrafting failed: HTTP 500')
    setup()
    expect(screen.getByRole('alert').textContent).toBe('Redrafting failed: HTTP 500')
  })
})
