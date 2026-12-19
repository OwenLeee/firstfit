import { type ReactNode, useContext, useMemo, useState } from 'react'
import {
  type CaseNoticeReporter,
  NoticeReporter,
  NoticeText,
  useCaseNotice,
} from './case-notice'

/**
 * Holds the case page's conflict notice outside the forms, so a form that
 * unmounts when the refetched case has moved on does not take the notice
 * with it. Mount it once per case page; leaving the page drops the notice.
 */
export function CaseNoticeProvider({ children }: { children: ReactNode }) {
  const [notice, setNotice] = useState<string | null>(null)
  const reporter = useMemo<CaseNoticeReporter>(
    () => ({ report: setNotice, clear: () => setNotice(null) }),
    [],
  )
  return (
    <NoticeReporter.Provider value={reporter}>
      <NoticeText.Provider value={notice}>{children}</NoticeText.Provider>
    </NoticeReporter.Provider>
  )
}

/** The notice itself, where the page shows it. */
export function CaseNoticeBanner() {
  const notice = useContext(NoticeText)
  const { clear } = useCaseNotice()
  if (notice === null) return null
  return (
    <div className="case-notice" role="alert">
      <span>{notice}</span>
      <button type="button" className="btn btn--quiet btn--sm" onClick={clear}>
        Dismiss
      </button>
    </div>
  )
}
