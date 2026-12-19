import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLiveUpdates } from './live'

class FakeEventSource {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 2
  static instances: FakeEventSource[] = []
  listeners = new Map<string, () => void>()
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  readyState = FakeEventSource.CONNECTING
  url: string
  constructor(url: string) {
    this.url = url
    FakeEventSource.instances.push(this)
  }
  get closed() {
    return this.readyState === FakeEventSource.CLOSED
  }
  addEventListener(type: string, fn: () => void) {
    this.listeners.set(type, fn)
  }
  close() {
    this.readyState = FakeEventSource.CLOSED
  }
  // What the browser does: open, drop and retry by itself, or give up for good.
  open() {
    this.readyState = FakeEventSource.OPEN
    this.onopen?.()
  }
  drop() {
    this.readyState = FakeEventSource.CONNECTING
    this.onerror?.()
  }
  fail() {
    this.readyState = FakeEventSource.CLOSED
    this.onerror?.()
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
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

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
    expect(keys(invalidate)).toEqual([['cases'], ['decisions'], ['doctors']])
  })

  it('a case update also refreshes dentist queries', () => {
    const { invalidate, source } = setup()
    source.listeners.get('case.updated')?.()
    expect(keys(invalidate)).toContainEqual(['doctors'])
  })

  it('says whether the stream is live, and when it reconnects', () => {
    const { hook, source } = setup()
    expect(hook.result.current).toBe('connecting')
    act(() => source.open())
    expect(hook.result.current).toBe('open')
    act(() => source.drop())
    expect(hook.result.current).toBe('reconnecting')
    act(() => source.open())
    expect(hook.result.current).toBe('open')
  })

  it('refetches when the connection opens or reopens', () => {
    const { invalidate, source } = setup()
    act(() => source.open())
    act(() => source.open())
    expect(keys(invalidate)).toEqual([
      ['cases'],
      ['decisions'],
      ['doctors'],
      ['cases'],
      ['decisions'],
      ['doctors'],
    ])
  })

  it('leaves a dropped connection to retry by itself', () => {
    vi.useFakeTimers()
    const { source } = setup()
    act(() => source.open())
    act(() => source.drop())
    act(() => vi.advanceTimersByTime(60_000))
    expect(FakeEventSource.instances).toHaveLength(1)
    expect(source.closed).toBe(false)
  })

  it('opens a new stream after a delay when the browser gives up', () => {
    vi.useFakeTimers()
    const { hook, invalidate, source } = setup()
    act(() => source.open())
    act(() => source.fail())
    expect(hook.result.current).toBe('reconnecting')
    act(() => vi.advanceTimersByTime(999))
    expect(FakeEventSource.instances).toHaveLength(1)
    act(() => vi.advanceTimersByTime(1))
    expect(FakeEventSource.instances).toHaveLength(2)
    const next = FakeEventSource.instances[1]
    expect(next.url).toBe('/api/events')
    expect(next.listeners.has('case.updated')).toBe(true)
    invalidate.mockClear()
    act(() => next.open())
    expect(hook.result.current).toBe('open')
    expect(keys(invalidate)).toEqual([['cases'], ['decisions'], ['doctors']])
  })

  it('waits longer after each failed attempt, up to a cap', () => {
    vi.useFakeTimers()
    setup()
    const waits: number[] = []
    for (let i = 0; i < 8; i++) {
      const current = FakeEventSource.instances.at(-1)!
      act(() => current.fail())
      let waited = 0
      while (FakeEventSource.instances.at(-1) === current && waited < 60_000) {
        act(() => vi.advanceTimersByTime(500))
        waited += 500
      }
      waits.push(waited)
    }
    expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000])
  })

  it('starts the delay again once a new stream opens', () => {
    vi.useFakeTimers()
    setup()
    act(() => FakeEventSource.instances[0].fail())
    act(() => vi.advanceTimersByTime(1000))
    act(() => FakeEventSource.instances[1].fail())
    act(() => vi.advanceTimersByTime(2000))
    act(() => FakeEventSource.instances[2].open())
    act(() => FakeEventSource.instances[2].fail())
    act(() => vi.advanceTimersByTime(1000))
    expect(FakeEventSource.instances).toHaveLength(4)
  })

  it('stops retrying on unmount', () => {
    vi.useFakeTimers()
    const { hook, source } = setup()
    act(() => source.fail())
    hook.unmount()
    act(() => vi.advanceTimersByTime(60_000))
    expect(FakeEventSource.instances).toHaveLength(1)
  })

  it('closes the reopened stream on unmount', () => {
    vi.useFakeTimers()
    const { hook, source } = setup()
    act(() => source.fail())
    act(() => vi.advanceTimersByTime(1000))
    const next = FakeEventSource.instances[1]
    hook.unmount()
    expect(next.closed).toBe(true)
  })

  it('closes the stream on unmount', () => {
    const { hook, source } = setup()
    expect(source.closed).toBe(false)
    hook.unmount()
    expect(source.closed).toBe(true)
  })
})
