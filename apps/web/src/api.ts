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
    // Each fetch re-signs the mesh URLs, which would make the viewer reload
    // the meshes, so only poll while QC is running (no heatmap yet).
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchInterval: (query) =>
      query.state.data?.status === 'QC_RUNNING' ? 2000 : false,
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
