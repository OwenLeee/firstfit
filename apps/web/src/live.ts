import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

export type LiveState = 'connecting' | 'open' | 'reconnecting'

/** Delay before opening a new stream after the browser gave up, doubling to a cap. */
const RETRY_FIRST_MS = 1000
const RETRY_MAX_MS = 30_000

/**
 * Keeps lab pages current: every case update on the event stream refetches
 * the case queries. EventSource reconnects by itself after a network drop,
 * but closes for good when a reconnect gets an error response (as while the
 * API restarts); then a new stream is opened after a growing delay. Mount it
 * only in lab layouts; the stream lists every case. Returns the connection
 * state, so the page can say whether it is live.
 */
export function useLiveUpdates(): LiveState {
  const queryClient = useQueryClient()
  const [state, setState] = useState<LiveState>('connecting')
  useEffect(() => {
    let source: EventSource | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let delay = RETRY_FIRST_MS
    const refresh = () => {
      // ['cases'] also covers each case, ['cases', id], and each list page.
      void queryClient.invalidateQueries({ queryKey: ['cases'] })
      void queryClient.invalidateQueries({ queryKey: ['decisions'] })
      // A dentist's figures count their cases, so they move with them.
      void queryClient.invalidateQueries({ queryKey: ['doctors'] })
    }
    const connect = () => {
      const current = new EventSource('/api/events')
      source = current
      current.addEventListener('case.updated', refresh)
      // Events fired while the connection was down are lost, so catch up on every (re)open.
      current.onopen = () => {
        delay = RETRY_FIRST_MS
        setState('open')
        refresh()
      }
      current.onerror = () => {
        setState('reconnecting')
        if (current.readyState !== EventSource.CLOSED) return
        retry = setTimeout(connect, delay)
        delay = Math.min(delay * 2, RETRY_MAX_MS)
      }
    }
    connect()
    return () => {
      clearTimeout(retry)
      source?.close()
    }
  }, [queryClient])
  return state
}
