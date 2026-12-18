import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLiveUpdates } from './live'

class FakeEventSource {
  static instances: FakeEventSource[] = []
  listeners = new Map<string, () => void>()
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  closed = false
  url: string
  constructor(url: string) {
    this.url = url
    FakeEventSource.instances.push(this)
  }
  addEventListener(type: string, fn: () => void) {
    this.listeners.set(type, fn)
  }
  close() {
    this.closed = true
  }
}

function setup() {
  const client = new QueryClient()
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  const hook = renderHook(() => useLiveUpdates(), { wrapper })
  return { invalidate, hook, source: FakeEventSource.instances[0] }
}

const keys = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.map((c) => (c[0] as { queryKey: unknown[] }).queryKey)

describe('useLiveUpdates', () => {
  beforeEach(() => {
    FakeEventSource.instances = []
    vi.stubGlobal('EventSource', FakeEventSource)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('subscribes to the event stream', () => {
    const { source } = setup()
    expect(FakeEventSource.instances).toHaveLength(1)
    expect(source.url).toBe('/api/events')
    expect(source.listeners.has('case.updated')).toBe(true)
  })

  it('refetches cases and decisions on a case update', () => {
    const { invalidate, source } = setup()
    expect(invalidate).not.toHaveBeenCalled()
    source.listeners.get('case.updated')?.()
    expect(keys(invalidate)).toEqual([['cases'], ['decisions']])
  })

  it('says whether the stream is live, and when it reconnects', () => {
    const { hook, source } = setup()
    expect(hook.result.current).toBe('connecting')
    act(() => source.onopen?.())
    expect(hook.result.current).toBe('open')
    act(() => source.onerror?.())
    expect(hook.result.current).toBe('reconnecting')
    act(() => source.onopen?.())
    expect(hook.result.current).toBe('open')
  })

  it('refetches when the connection opens or reopens', () => {
    const { invalidate, source } = setup()
    act(() => source.onopen?.())
    act(() => source.onopen?.())
    expect(keys(invalidate)).toEqual([
      ['cases'],
      ['decisions'],
      ['cases'],
      ['decisions'],
    ])
  })

  it('closes the stream on unmount', () => {
    const { hook, source } = setup()
    expect(source.closed).toBe(false)
    hook.unmount()
    expect(source.closed).toBe(true)
  })
})
