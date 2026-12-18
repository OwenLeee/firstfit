import { type ReactNode, useState } from 'react'
import { DraftEditsContext } from './draft-edits'

/** Holds whether the draft under review has unsaved edits; see draft-edits. */
export function DraftEditsProvider({ children }: { children: ReactNode }) {
  const [edited, setEdited] = useState(false)
  return (
    <DraftEditsContext.Provider value={{ edited, setEdited }}>
      {children}
    </DraftEditsContext.Provider>
  )
}
