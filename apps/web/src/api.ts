import type { components, paths } from '@firstfit/contracts/api'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import createClient from 'openapi-fetch'
import { useCaseNotice } from './cases/case-notice'
import { formatStatus } from './format'

export type CaseSummary = components['schemas']['CaseSummaryDto']
export type CasePage = components['schemas']['CasePageDto']
/**
 * `open`: every case not shipped yet, and remakes waiting for a decision;
 * `review`: the cases waiting for the lab; `shipped`: shipped cases without a
 * remake; `all`: every case.
 */
export type CaseListView = NonNullable<
  NonNullable<paths['/cases']['get']['parameters']['query']>['view']
>
export type CaseDetail = components['schemas']['CaseDetailDto']
export type CaseEvent = components['schemas']['CaseEventDto']
export type QcFinding = components['schemas']['QcFindingDto']

// The Vite dev server proxies /api to the Nest API (see vite.config.ts).
export const api = createClient<paths>({
  baseUrl: new URL('/api', window.location.origin).href,
})

/**
 * A step refused with 409 because the case has moved on. Its message is the
 * page-level notice: "Not recorded: …" with what the case has now.
 */
export class ConflictError extends Error {}

/** The notice for a 409 whose body names the case's status now. */
export function statusConflict(error: unknown, fallback: string): ConflictError {
  const status = (error as { status?: unknown } | undefined)?.status
  return new ConflictError(
    typeof status === 'string'
      ? `Not recorded: the case is now ${formatStatus(status)}.`
      : `Not recorded: ${fallback}`,
  )
}

/** A request the API answered with an error status. */
export class HttpError extends Error {
  status: number
  constructor(what: string, status: number) {
    super(`${what} failed: HTTP ${status}`)
    this.status = status
  }
}

function failed(what: string, response: Response): Error {
  return new HttpError(what, response.status)
}

/** Cases per page of the lab case list. */
export const CASE_PAGE_SIZE = 20

/**
 * One page of the case list. The key sits under ['cases'], so every case
 * invalidation refreshes it, and 'list' keeps it apart from a case's
 * ['cases', id]. While another page of the same view loads, the page shown
 * before stays as placeholder data; a different view starts empty.
 */
export function useCases({
  view,
  status,
  page,
  pageSize = CASE_PAGE_SIZE,
}: {
  view: CaseListView
  /** Only the cases in this status. */
  status?: CaseSummary['status']
  page: number
  pageSize?: number
}) {
  return useQuery({
    queryKey: ['cases', 'list', { view, status, page, pageSize }] as const,
    queryFn: async () => {
      const { data, response } = await api.GET('/cases', {
        params: { query: { view, status, page, pageSize } },
      })
      if (!data) throw failed('Loading cases', response)
      return data
    },
    placeholderData: (previous, previousQuery) => {
      const before = previousQuery?.queryKey[2]
      return before?.view === view &&
        before.status === status &&
        before.pageSize === pageSize
        ? previous
        : undefined
    },
  })
}

export type DoctorRow = components['schemas']['DoctorRowDto']
export type DoctorDetail = components['schemas']['DoctorDetailDto']
export type Rate = components['schemas']['RateDto']
/** What every $ estimate carries: its label, figure, formula and inputs. */
export type Estimate = Pick<
  components['schemas']['PreventedEstimateDto'],
  'label' | 'usd' | 'formula' | 'inputs'
>
/** `90d`: cases scanned in the last 90 days; `all`: every case. */
export type DoctorPeriod = DoctorDetail['period']

/** Every dentist, in surname order, with the period's figures. */
export function useDoctors(period: DoctorPeriod) {
  return useQuery({
    queryKey: ['doctors', 'list', period] as const,
    queryFn: async () => {
      const { data, response } = await api.GET('/doctors', {
        params: { query: { period } },
      })
      if (!data) throw failed('Loading dentists', response)
      return data
    },
  })
}

/** One dentist's figures for the period. */
export function useDoctor(id: string, period: DoctorPeriod) {
  return useQuery({
    queryKey: ['doctors', id, period] as const,
    queryFn: async () => {
      const { data, response } = await api.GET('/doctors/{id}', {
        params: { path: { id }, query: { period } },
      })
      if (!data) throw failed('Loading the dentist', response)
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
export type RxMaterialName = components['schemas']['RxMaterialName']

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
        body: { scenario },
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
      const { error, response } = await api.POST('/intake/simulate/rescan', {
        body: { caseId },
      })
      if (response.status === 409) {
        throw new Error(
          apiMessage(error, 'This case is no longer waiting for a rescan.'),
        )
      }
      if (!response.ok) throw failed('Submitting the rescan', response)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['cases'] }),
  })
}

/** What an Rx confirm gives: a value for each field with an open question. */
export type RxConfirmFields = Omit<
  components['schemas']['ConfirmRxDto'],
  'confirmedBy'
>

export function useConfirmRx(caseId: string) {
  const queryClient = useQueryClient()
  const notice = useCaseNotice()
  return useMutation({
    mutationFn: async (fields: RxConfirmFields) => {
      const { error, response } = await api.POST('/cases/{id}/rx/confirm', {
        params: { path: { id: caseId } },
        body: { ...fields, confirmedBy: TECHNICIAN },
      })
      // A 409 or 400 carries a plain reason (already confirmed, a field left
      // out, or the scan and the Rx don't fit the case's state).
      if (response.status === 409 || response.status === 400) {
        throw new Error(apiMessage(error, "The Rx can't be confirmed now."))
      }
      if (!response.ok) throw failed('Confirming the Rx', response)
    },
    // Something was recorded: an earlier conflict notice is out of date.
    onSuccess: () => notice.clear(),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['cases'] }),
  })
}

export type FollowUpOutcome = components['schemas']['FollowUpOutcome']

/**
 * Mutation callbacks that send a 409 to the page's conflict notice and clear
 * it on success. They run before onSettled refetches the case, so they still
 * reach the page when the form that asked has unmounted.
 */
function reportsConflicts(notice: ReturnType<typeof useCaseNotice>) {
  return {
    onSuccess: () => notice.clear(),
    onError: (err: Error) => {
      if (err instanceof ConflictError) notice.report(err.message)
    },
  }
}

/**
 * Records what was agreed on a follow-up call. A 409 means the case has
 * moved on: the error names the status it has now.
 */
export function useFollowUp(caseId: string) {
  const queryClient = useQueryClient()
  const notice = useCaseNotice()
  return useMutation({
    mutationFn: async (body: {
      outcome: FollowUpOutcome
      note: string
      recordedBy: string
    }) => {
      const { data, error, response } = await api.POST('/cases/{id}/follow-up', {
        params: { path: { id: caseId } },
        body,
      })
      if (response.status === 409) {
        throw statusConflict(error, 'the case is no longer waiting for a follow-up.')
      }
      if (response.status === 400) {
        throw new Error(apiMessage(error, 'The outcome could not be recorded.'))
      }
      if (!data) throw failed('Recording the outcome', response)
      return data
    },
    ...reportsConflicts(notice),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['cases'] }),
  })
}

export type RemakeView = components['schemas']['RemakeViewDto']
export type RemakeReason = components['schemas']['RemakeReason']
export type RemakeOutcome = components['schemas']['RemakeOutcome']
export type GuaranteeSuggestion = components['schemas']['GuaranteeSuggestion']
export type SuggestionBasis = components['schemas']['SuggestionBasisDto']
export type LogRemakeRequest = components['schemas']['LogRemakeRequestDto']
export type RemakeDecisionRequest = components['schemas']['RemakeDecisionRequestDto']

/** Marks a passed case as shipped. A 409 names the status the case has now. */
export function useShipCase(caseId: string) {
  const queryClient = useQueryClient()
  const notice = useCaseNotice()
  return useMutation({
    mutationFn: async (shippedBy: string) => {
      const { data, error, response } = await api.POST('/cases/{id}/ship', {
        params: { path: { id: caseId } },
        body: { shippedBy },
      })
      if (response.status === 409) {
        throw statusConflict(error, 'the case can no longer be shipped.')
      }
      if (response.status === 400) {
        throw new Error(apiMessage(error, 'The case could not be marked shipped.'))
      }
      if (!data) throw failed('Marking the case shipped', response)
      return data
    },
    ...reportsConflicts(notice),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['cases'] }),
  })
}

/** Logs a remake on a shipped case. A 409 names the status the case has now. */
export function useLogRemake(caseId: string) {
  const queryClient = useQueryClient()
  const notice = useCaseNotice()
  return useMutation({
    mutationFn: async (body: LogRemakeRequest) => {
      const { data, error, response } = await api.POST('/cases/{id}/remake', {
        params: { path: { id: caseId } },
        body,
      })
      if (response.status === 409) {
        throw statusConflict(error, 'a remake can no longer be logged on this case.')
      }
      if (response.status === 400) {
        throw new Error(apiMessage(error, 'The remake could not be logged.'))
      }
      if (!data) throw failed('Logging the remake', response)
      return data
    },
    ...reportsConflicts(notice),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['cases'] }),
  })
}

/**
 * Records the lab's decision on a remake. A 409 means a decision is already
 * recorded (the body is the remake with it) or the case has moved on; the
 * refetch then shows what the case has now.
 */
export function useRemakeDecision(caseId: string) {
  const queryClient = useQueryClient()
  const notice = useCaseNotice()
  return useMutation({
    mutationFn: async (body: RemakeDecisionRequest) => {
      const { data, error, response } = await api.POST(
        '/cases/{id}/remake/decision',
        { params: { path: { id: caseId } }, body },
      )
      if (response.status === 409) {
        const recorded = (error as { decision?: unknown } | undefined)?.decision
        if (recorded) {
          throw new ConflictError(
            'Not recorded: a decision on this remake was already recorded. It is shown below.',
          )
        }
        throw statusConflict(error, 'the remake can no longer be decided.')
      }
      if (response.status === 400) {
        throw new Error(apiMessage(error, 'The decision could not be recorded.'))
      }
      if (!data) throw failed('Recording the decision', response)
      return data
    },
    ...reportsConflicts(notice),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['cases'] }),
  })
}

export function useSendDecision(caseId: string) {
  const queryClient = useQueryClient()
  const notice = useCaseNotice()
  return useMutation({
    mutationFn: async (message: DecisionDraft) => {
      const { data, error, response } = await api.POST(
        '/cases/{id}/decision-request/send',
        {
          params: { path: { id: caseId } },
          body: {
            subject: message.subject,
            body: message.body,
            options: message.options,
            reviewedBy: TECHNICIAN,
          },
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
    onSuccess: () => notice.clear(),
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

/** Issues a new dentist link; earlier links stop working. */
export function useDentistLink(caseId: string) {
  return useMutation({
    mutationFn: async () => {
      const { data, error, response } = await api.POST(
        '/cases/{id}/decision-request/link',
        { params: { path: { id: caseId } } },
      )
      // A 409 carries a plain reason (no request out, or its link expired).
      if (response.status === 409) {
        throw new Error(
          apiMessage(error, 'There is no dentist request to issue a link for.'),
        )
      }
      if (!data) throw failed('Creating the dentist link', response)
      return data
    },
  })
}

/**
 * One page of the requests sent automatically. While another page loads, the
 * page shown before stays as placeholder data.
 */
export function useAutoSent(page: number) {
  return useQuery({
    queryKey: ['decisions', 'auto-sent', page] as const,
    queryFn: async () => {
      const { data, response } = await api.GET('/decisions/auto-sent', {
        params: { query: { page, pageSize: CASE_PAGE_SIZE } },
      })
      if (!data) throw failed('Loading auto-sent cases', response)
      return data
    },
    placeholderData: (previous) => previous,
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
        body: { enabled },
      })
      if (!response.ok) throw failed('Updating the policy', response)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['policies'] }),
  })
}

export type DentistRequestView = components['schemas']['DentistRequestViewDto']
export type DentistResolvedView = components['schemas']['DentistResolvedViewDto']
export type DentistRescanReceivedView =
  components['schemas']['DentistRescanReceivedViewDto']
/** Discriminated by `state`: resolved and rescan_received carry no message and no scan. */
export type DentistView =
  | DentistRequestView
  | DentistResolvedView
  | DentistRescanReceivedView
export type DentistChoice = components['schemas']['DecisionChoice']
export type DentistDecidedBy = components['schemas']['DecidedBy']

/** What the dentist page shows: the request, or a plain message for a dead link. */
export type DentistLoad =
  | {
      kind: 'view'
      view: DentistView
      /** True when the choice just sent was refused because the case had already moved on. */
      conflict?: boolean
    }
  | { kind: 'message'; message: string }

const LINK_NOT_VALID = 'This link is not valid.'

/** Narrows a non-2xx body of the decision endpoint to the page it carries on a 409. */
function isDentistView(body: unknown): body is DentistView {
  return (
    typeof body === 'object' &&
    body !== null &&
    'caseRef' in body &&
    'state' in body &&
    'decision' in body
  )
}

/** The plain reason an API refusal carries in `message`, or the fallback. */
function apiMessage(error: unknown, fallback: string): string {
  const m = (error as { message?: unknown } | undefined)?.message
  return typeof m === 'string' && m ? m : fallback
}

export function useDentistView(token: string) {
  return useQuery({
    queryKey: ['dentist', token],
    queryFn: async (): Promise<DentistLoad> => {
      const { data, error, response } = await api.GET('/d/{token}', {
        params: { path: { token } },
      })
      if (data) return { kind: 'view', view: data }
      if (response.status === 404) {
        return { kind: 'message', message: apiMessage(error, LINK_NOT_VALID) }
      }
      if (response.status === 410) {
        return {
          kind: 'message',
          message: apiMessage(error, 'This link has expired.'),
        }
      }
      throw failed('Loading the request', response)
    },
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  })
}

export function useDentistDecision(token: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (body: {
      choice: DentistChoice
      decidedBy: DentistDecidedBy
    }): Promise<DentistLoad> => {
      const { data, error, response } = await api.POST('/d/{token}/decision', {
        params: { path: { token } },
        body,
      })
      if (data) return { kind: 'view', view: data }
      // Already decided: the body is the page with the recorded choice, if any.
      if (response.status === 409 && isDentistView(error)) {
        return { kind: 'view', view: error, conflict: true }
      }
      if (response.status === 404 || response.status === 410) {
        return { kind: 'message', message: apiMessage(error, LINK_NOT_VALID) }
      }
      throw failed('Sending your choice', response)
    },
    onSuccess: (load) => queryClient.setQueryData(['dentist', token], load),
  })
}
