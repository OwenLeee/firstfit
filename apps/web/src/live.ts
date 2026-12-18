import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'

/**
 * Keeps lab pages current: every case update on the event stream refetches
 * the case queries. EventSource reconnects by itself after a drop. Mount it
 * only in lab layouts; the stream lists every case.
 */
export function useLiveUpdates(): void {
  const queryClient = useQueryClient()
  useEffect(() => {
    const source = new EventSource('/api/events')
    const refresh = () => {
      // ['cases'] also covers ['cases', id].
      void queryClient.invalidateQueries({ queryKey: ['cases'] })
      void queryClient.invalidateQueries({ queryKey: ['decisions'] })
    }
    source.addEventListener('case.updated', refresh)
    // Events fired while the connection was down are lost, so catch up on every (re)open.
    source.onopen = refresh
    return () => source.close()
  }, [queryClient])
}
