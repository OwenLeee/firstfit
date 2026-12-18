import { createPortal } from 'react-dom'
import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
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
  floating = false,
  children,
}: {
  as?: 'span' | 'mark'
  className?: string
  tooltip: string
  /** Let a long tooltip wrap instead of staying on one line. */
  wrap?: boolean
  /**
   * Show the tooltip in the page body, fixed above the trigger, so no
   * scrolling or clipping ancestor (a table container) can cut it off.
   */
  floating?: boolean
  children: ReactNode
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  // How the pointer went down, and whether the tooltip was open then: before
  // the hover or focus that the same tap brings opened it.
  const triggerRef = useRef<HTMLElement | null>(null)
  const [pos, setPos] = useState<CSSProperties | undefined>()
  const pointer = useRef<{ type: string; wasOpen: boolean } | null>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const close = () => setOpen(false)
    document.addEventListener('keydown', onKey)
    // A fixed tooltip would be left behind when the page moves under it.
    if (floating) {
      window.addEventListener('scroll', close, true)
      window.addEventListener('resize', close)
    }
    return () => {
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [open, floating])

  useLayoutEffect(() => {
    if (!open || !floating || !triggerRef.current) return
    const r = triggerRef.current.getBoundingClientRect()
    const left = Math.max(4, Math.min(r.left, window.innerWidth - 268))
    setPos({
      position: 'fixed',
      left,
      bottom: window.innerHeight - r.top + 4,
    })
  }, [open, floating])

  const tip = (
    <span
      role="tooltip"
      id={id}
      className={wrap ? 'rx-tooltip wrap' : 'rx-tooltip'}
      style={floating ? (pos ?? { position: 'fixed' }) : undefined}
      hidden={!open}
    >
      {tooltip}
    </span>
  )

  return (
    <span className="rx-mention">
      <Tag
        ref={(el: HTMLElement | null) => {
          triggerRef.current = el
        }}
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
      {floating && open
        ? createPortal(tip, document.body)
        : tip}
    </span>
  )
}
