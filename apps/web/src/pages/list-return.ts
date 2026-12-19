/** What the case list's links carry in router state, for the way back. */
export type ListReturnState = { listSearch: string }

/** The router state for a case opened from the list at `search` (`?view=review&page=2`). */
export function listReturnState(search: string): ListReturnState {
  return { listSearch: search }
}

/**
 * Where the case page's "All cases" link goes: the list at the tab and page
 * the case was opened from, or its first page when opened directly.
 */
export function listReturnPath(state: unknown): string {
  const search = (state as Partial<ListReturnState> | null)?.listSearch
  return typeof search === 'string' && /^\?[^#/]*$/.test(search)
    ? `/lab/cases${search}`
    : '/lab/cases'
}
