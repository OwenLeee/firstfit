import { createContext, useContext, useEffect } from 'react'

type DraftEdits = { edited: boolean; setEdited: (edited: boolean) => void }

/**
 * Whether the draft under review has unsaved edits, shared across the case
 * page so an action elsewhere that redrafts it asks first. Provided by
 * DraftEditsProvider; without one, nothing is ever edited.
 */
export const DraftEditsContext = createContext<DraftEdits>({
  edited: false,
  setEdited: () => {},
})

/** Whether the draft under review has unsaved edits. */
export function useDraftEdited(): boolean {
  return useContext(DraftEditsContext).edited
}

/** Called by the draft editor; an unmounted editor has no edits. */
export function useReportDraftEdited(edited: boolean): void {
  const { setEdited } = useContext(DraftEditsContext)
  useEffect(() => {
    setEdited(edited)
    return () => setEdited(false)
  }, [edited, setEdited])
}
