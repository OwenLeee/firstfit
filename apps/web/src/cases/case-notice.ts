import { createContext, useContext } from 'react'

/** Reports to the case page's one conflict notice. */
export type CaseNoticeReporter = {
  /** Shows `message` until something is recorded or the page is left. */
  report: (message: string) => void
  clear: () => void
}

export const NoticeText = createContext<string | null>(null)
export const NoticeReporter = createContext<CaseNoticeReporter>({
  report: () => {},
  clear: () => {},
})

export function useCaseNotice(): CaseNoticeReporter {
  return useContext(NoticeReporter)
}
