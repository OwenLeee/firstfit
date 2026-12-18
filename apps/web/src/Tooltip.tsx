import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'

/**
 * A focusable term with a tooltip. The tooltip shows on hover, keyboard focus
 * and tap or click; a second tap, Enter or Space hides it again, and Escape
 * (from anywhere) or leaving it hides it.
 */
export function Tooltip({
  as: Tag = 'span',
  className,
  tooltip,
  wrap = false,
  children,
}: {
  as?: 'span' | 'mark'
  className?: string
  tooltip: string
  /** Let a long tooltip wrap instead of staying on one line. */
  wrap?: boolean
  children: ReactNode
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  // How the pointer went down, and whether the tooltip was open then: before
  // the hover or focus that the same tap brings opened it.
  const pointer = useRef<{ type: string; wasOpen: boolean } | null>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <span className="rx-mention">
      <Tag
        className={className}
        tabIndex={0}
        aria-describedby={id}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onPointerDown={(e) => {
          pointer.current = { type: e.pointerType, wasOpen: open }
        }}
        onClick={() => {
          const down = pointer.current
          pointer.current = null
          // A mouse click lands on a tooltip its hover already shows.
          if (down?.type === 'mouse') setOpen(true)
          else setOpen(!(down?.wasOpen ?? open))
        }}
        onKeyDown={(e: KeyboardEvent) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setOpen((o) => !o)
          }
        }}
      >
        {children}
      </Tag>
      <span
        role="tooltip"
        id={id}
        className={wrap ? 'rx-tooltip wrap' : 'rx-tooltip'}
        hidden={!open}
      >
        {tooltip}
      </span>
    </span>
  )
}
