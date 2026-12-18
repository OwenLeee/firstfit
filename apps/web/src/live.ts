import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

export type LiveState = 'connecting' | 'open' | 'reconnecting'

/**
 * Keeps lab pages current: every case update on the event stream refetches
 * the case queries. EventSource reconnects by itself after a drop. Mount it
 * only in lab layouts; the stream lists every case. Returns the connection
 * state, so the page can say whether it is live.
 */
export function useLiveUpdates(): LiveState {
  const queryClient = useQueryClient()
  const [state, setState] = useState<LiveState>('connecting')
  useEffect(() => {
    const source = new EventSource('/api/events')
    const refresh = () => {
      // ['cases'] also covers ['cases', id].
      void queryClient.invalidateQueries({ queryKey: ['cases'] })
      void queryClient.invalidateQueries({ queryKey: ['decisions'] })
    }
    source.addEventListener('case.updated', refresh)
    // Events fired while the connection was down are lost, so catch up on every (re)open.
    source.onopen = () => {
      setState('open')
      refresh()
    }
    source.onerror = () => setState('reconnecting')
    return () => source.close()
  }, [queryClient])
  return state
}
