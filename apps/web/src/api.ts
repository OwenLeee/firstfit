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
    staleTime: Infinity,
    refetchOnWindowFocus: false,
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

export type Scenario = components['schemas']['ScenarioDto']
export type AutoSent = components['schemas']['AutoSentDto']
export type Policy = components['schemas']['PolicyDto']
export type DecisionDraft = components['schemas']['DecisionDraftDto']
export type CaseDecision = components['schemas']['CaseDecisionDto']
export type DecisionOptionKey = components['schemas']['DecisionOptionKey']
export type Material = components['schemas']['Material']

/** There is no user system yet; every lab action is attributed to this name. */
export const TECHNICIAN = 'Lab technician'

/** Thrown by a send the guardrail rejected (HTTP 422). */
export class GuardrailError extends Error {
  violations: string[]
  constructor(violations: string[]) {
    super('The message was rejected')
    this.violations = violations
  }
}

// The generated contract declares no request bodies for these routes, so the
// bodies are cast; the API validates them.
const body = (value: unknown) => value as never

export function useScenarios() {
  return useQuery({
    queryKey: ['scenarios'],
    queryFn: async () => {
      const { data, response } = await api.GET('/intake/scenarios')
      if (!data) throw failed('Loading scenarios', response)
      return data
    },
    staleTime: Infinity,
  })
}

export function useSimulateIntake() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (scenario: Scenario['key']) => {
      const { response } = await api.POST('/intake/simulate', {
        body: body({ scenario }),
      })
      if (!response.ok) throw failed('Submitting the scan', response)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['cases'] }),
  })
}

export function useSimulateRescan() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (caseId: string) => {
      const { response } = await api.POST('/intake/simulate/rescan', {
        body: body({ caseId }),
      })
      if (!response.ok) throw failed('Submitting the rescan', response)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['cases'] }),
  })
}

export function useConfirmMaterial(caseId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (material: Material) => {
      const { response } = await api.POST('/cases/{id}/rx/confirm', {
        params: { path: { id: caseId } },
        body: body({ material, confirmedBy: TECHNICIAN }),
      })
      if (!response.ok) throw failed('Confirming the material', response)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['cases'] }),
  })
}

export function useSendDecision(caseId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (message: DecisionDraft) => {
      const { data, error, response } = await api.POST(
        '/cases/{id}/decision-request/send',
        {
          params: { path: { id: caseId } },
          body: body({
            subject: message.subject,
            body: message.body,
            options: message.options,
            reviewedBy: TECHNICIAN,
          }),
        },
      )
      if (response.status === 422) {
        // openapi-fetch puts non-2xx bodies in `error`.
        const violations = (error as { violations?: string[] } | undefined)
          ?.violations
        throw new GuardrailError(violations ?? [])
      }
      if (!response.ok) throw failed('Sending to the dentist', response)
      return data
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['cases'] })
      void queryClient.invalidateQueries({ queryKey: ['decisions'] })
    },
  })
}

export function useRedraft(caseId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const { response } = await api.POST(
        '/cases/{id}/decision-request/redraft',
        { params: { path: { id: caseId } } },
      )
      if (!response.ok) throw failed('Redrafting', response)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['cases'] }),
  })
}

/** Rotates the magic link and opens the new dentist URL in a new tab. */
export function useDentistLink(caseId: string) {
  return useMutation({
    mutationFn: async () => {
      // Open synchronously so the popup blocker allows it, then point it at the URL.
      const tab = window.open('', '_blank')
      const { data, response } = await api.POST(
        '/cases/{id}/decision-request/link',
        { params: { path: { id: caseId } } },
      )
      if (!data) {
        tab?.close()
        throw failed('Creating the dentist link', response)
      }
      if (tab) tab.location.href = data.dentistUrl
      return data
    },
  })
}

export function useAutoSent() {
  return useQuery({
    queryKey: ['decisions', 'auto-sent'],
    queryFn: async () => {
      const { data, response } = await api.GET('/decisions/auto-sent')
      if (!data) throw failed('Loading auto-sent cases', response)
      return data
    },
  })
}

export function usePolicies() {
  return useQuery({
    queryKey: ['policies'],
    queryFn: async () => {
      const { data, response } = await api.GET('/policies')
      if (!data) throw failed('Loading policies', response)
      return data
    },
  })
}

export function useTogglePolicy() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, enabled }: { id: string; enabled: boolean }) => {
      const { response } = await api.PATCH('/policies/{id}', {
        params: { path: { id } },
        body: body({ enabled }),
      })
      if (!response.ok) throw failed('Updating the policy', response)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['policies'] }),
  })
}
