import type { ReactNode } from 'react'

/** Shape marks for statuses and verdicts: one stroke family, 16 px grid. */
const SHAPES = {
  circle: <circle cx="8" cy="8" r="6" />,
  circleDot: (
    <>
      <circle cx="8" cy="8" r="6" />
      <circle cx="8" cy="8" r="2.4" fill="currentColor" stroke="none" />
    </>
  ),
  dashed: <circle cx="8" cy="8" r="6" strokeDasharray="2.4 2.4" />,
  quarter: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 2a6 6 0 0 1 6 6H8z" fill="currentColor" stroke="none" />
    </>
  ),
  triangle: (
    <>
      <path d="M8 2.2 14.4 13.6H1.6Z" />
      <path d="M8 6.6v3.2" />
      <circle cx="8" cy="11.6" r=".6" fill="currentColor" />
    </>
  ),
  octagon: (
    <>
      <path d="M5.5 1.8h5l3.7 3.7v5l-3.7 3.7h-5L1.8 10.5v-5Z" />
      <path d="M5.2 8h5.6" />
    </>
  ),
  diamond: (
    <>
      <path d="M8 1.6 14.4 8 8 14.4 1.6 8Z" />
      <path d="M8 5.6v3.2" />
      <circle cx="8" cy="10.8" r=".6" fill="currentColor" />
    </>
  ),
  square: (
    <>
      <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="1" />
      <path d="M5.2 8h5.6M8 5.2v5.6" />
    </>
  ),
  sheet: (
    <>
      <rect x="3" y="1.8" width="10" height="12.4" rx="1" />
      <path d="M5.6 5.6h4.8M5.6 8.2h4.8M5.6 10.8h2.8" />
    </>
  ),
  hourglass: (
    <>
      <path d="M4 1.8h8M4 14.2h8" />
      <path d="M5 1.8c0 3.2 3 4 3 6.2s-3 3-3 6.2M11 1.8c0 3.2-3 4-3 6.2s3 3 3 6.2" />
    </>
  ),
  check: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="m5.3 8.2 1.9 1.9 3.6-4" />
    </>
  ),
  remakeReview: (
    <>
      <rect x="3" y="1.8" width="10" height="12.4" rx="1" />
      <path d="M10.4 7.6H6.2M7.8 5.8 6 7.6l1.8 1.8" />
      <path d="M5.6 11.2h4.8" />
    </>
  ),
  remakeWork: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M10.8 9.6a3 3 0 1 1-.4-3.6" />
      <path d="M10.8 4.2v2.2H8.6" />
    </>
  ),
  seal: (
    <>
      <path d="M8 1.2 9.6 2.6l2.1-.2.6 2 1.8 1.1-.8 2 .8 2-1.8 1.1-.6 2-2.1-.2L8 14.8l-1.6-1.4-2.1.2-.6-2-1.8-1.1.8-2-.8-2 1.8-1.1.6-2 2.1.2Z" />
      <path d="m5.6 8.1 1.6 1.6 3.2-3.4" />
    </>
  ),
  pending: (
    <>
      <circle cx="8" cy="8" r="6" strokeDasharray="2.4 2.4" />
      <path d="M8 5v3.2l2 1.4" />
    </>
  ),
  excluded: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M3.8 12.2l8.4-8.4" />
    </>
  ),
} satisfies Record<string, ReactNode>

export type GlyphName = keyof typeof SHAPES

/** A decorative shape; the word next to it carries the meaning. */
export function Glyph({ name, className }: { name: GlyphName; className?: string }) {
  return (
    <svg
      className={className ? `glyph ${className}` : 'glyph'}
      viewBox="0 0 16 16"
      aria-hidden="true"
      focusable="false"
    >
      {SHAPES[name]}
    </svg>
  )
}

/** Interface icons, 24 px grid, same stroke family. */
const ICONS = {
  mark: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5v4M12 16.5v4M3.5 12h4M16.5 12h4" />
      <circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" />
    </>
  ),
  link: (
    <>
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
    </>
  ),
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="1.5" />
      <path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8" />
    </>
  ),
  open: (
    <>
      <path d="M14 4h6v6M20 4l-9 9" />
      <path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10" />
    </>
  ),
  policy: (
    <>
      <path d="M6 3.5h8l4 4v13H6z" />
      <path d="M14 3.5v4h4M9 12h6M9 15.5h6" />
    </>
  ),
  person: (
    <>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  back: <path d="M19 12H5m6-6-6 6 6 6" />,
  rescan: (
    <>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
      <path d="M19.5 4.5v4h-4" />
    </>
  ),
  phone: (
    <path d="M6.5 4h3l1.5 4-2 1.3a10 10 0 0 0 5.7 5.7l1.3-2 4 1.5v3a2 2 0 0 1-2.2 2A16 16 0 0 1 4.5 6.2 2 2 0 0 1 6.5 4z" />
  ),
  forward: <path d="M5 12h14m-6-6 6 6-6 6" />,
  chevron: <path d="m9 6 6 6-6 6" />,
  reload: (
    <>
      <path d="M4.5 12a7.5 7.5 0 0 1 12.8-5.3L19.5 9" />
      <path d="M19.5 4.5V9H15" />
      <path d="M19.5 12a7.5 7.5 0 0 1-12.8 5.3L4.5 15" />
      <path d="M4.5 19.5V15H9" />
    </>
  ),
} satisfies Record<string, ReactNode>

export type IconName = keyof typeof ICONS

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg
      className={className ? `ico ${className}` : 'ico'}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      {ICONS[name]}
    </svg>
  )
}
