import { useEffect, useRef } from 'react'

/**
 * For a control that a confirmation replaces while it is open: once the
 * confirmation closes, focus goes back to the control, so keyboard users
 * carry on where they were. Attach the returned ref to the control.
 */
export function useReturnFocus<T extends HTMLElement>(open: boolean) {
  const ref = useRef<T>(null)
  const wasOpen = useRef(open)
  useEffect(() => {
    if (wasOpen.current && !open) ref.current?.focus()
    wasOpen.current = open
  }, [open])
  return ref
}
