import type { components, paths } from '@firstfit/contracts/api'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import createClient from 'openapi-fetch'

export type CaseSummary = components['schemas']['CaseSummaryDto']
export type CaseDetail = components['schemas']['CaseDetailDto']
export type CaseEvent = components['schemas']['CaseEventDto']
export type QcFinding = components['schemas']['QcFindingDto']

// The Vite dev server proxies /api to the Nest API (see vite.config.ts).
export const api = createClient<paths>({
  baseUrl: new URL('/api', window.location.origin).href,
})

function failed(what: string, response: Response): Error {
  return new Error(`${what} failed: HTTP ${response.status}`)
}

export function useCases() {
  return useQuery({
    queryKey: ['cases'],
    queryFn: async () => {
      const { data, response } = await api.GET('/cases')
      if (!data) throw failed('Loading cases', response)
      return data
    },
    // Polling until server-sent events replace it.
    refetchInterval: 2000,
  })
}

export function useCase(id: string) {
  return useQuery({
    queryKey: ['cases', id],
    queryFn: async () => {
      const { data, response } = await api.GET('/cases/{id}', {
        params: { path: { id } },
      })
      if (!data) throw failed('Loading the case', response)
      return data
    },
    // Poll only while a QC job is actually running. With qcError set nothing
    // changes until the user retries (which invalidates this query). The
    // re-signed mesh URLs in each response are kept stable by file id on the
    // detail page, so polling does not reload the viewer.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => {
      const c = query.state.data
      return c?.status === 'QC_RUNNING' && c.qcError === null ? 2000 : false
    },
  })
}

export function useRetryQc(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const { response } = await api.POST('/cases/{id}/qc/retry', {
        params: { path: { id } },
      })
      if (!response.ok) throw failed('Retrying QC', response)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['cases'] }),
  })
}
