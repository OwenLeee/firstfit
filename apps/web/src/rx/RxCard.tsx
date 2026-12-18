import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'
import {
  type CaseDetail,
  type Material,
  type RxMaterialName,
  useConfirmMaterial,
} from '../api'
import { DiscardConfirm } from '../decisions/DiscardConfirm'
import { useDraftEdited } from '../decisions/draft-edits'
import { isRxConfirmed } from '../format'
import { highlightSpans, type Segment } from './highlight'

/** The parts of a case the Rx card reads. */
export type RxCase = Pick<
  CaseDetail,
  | 'id'
  | 'status'
  | 'guaranteeStatus'
  | 'material'
  | 'materialName'
  | 'materialSource'
  | 'rx'
  | 'events'
>

type Rx = NonNullable<CaseDetail['rx']>
type MergedField = Rx['merge']['material']

/** Each material with the lowercase name the Rx merge uses for it. */
const MATERIALS: { value: Material; mergeName: RxMaterialName }[] = [
  { value: 'ZIRCONIA', mergeName: 'zirconia' },
  { value: 'LITHIUM_DISILICATE', mergeName: 'lithium_disilicate' },
  { value: 'PFM', mergeName: 'pfm' },
  { value: 'FULL_METAL', mergeName: 'full_metal' },
  { value: 'OTHER', mergeName: 'other' },
]

/** Who set the material when a technician confirmed it. */
const TECHNICIAN = 'Technician'

function chipFor(
  field: MergedField,
  technicianChosen: boolean,
): { label: string; className: string } | null {
  if (technicianChosen) return { label: TECHNICIAN, className: 'chip-tech' }
  if (field.source === 'structured')
    return { label: 'Field', className: 'chip-field' }
  if (field.source === 'llm') return { label: 'AI', className: 'chip-ai' }
  return null
}

/** Statuses where the case waits on review or the dentist. */
const WAITING: CaseDetail['status'][] = [
  'PENDING_REVIEW',
  'AWAITING_DECISION',
  'ON_HOLD',
]

/** A confirm there is only recorded; the request already sent stays. */
const RECORD_ONLY: CaseDetail['status'][] = ['AWAITING_DECISION', 'ON_HOLD']

/**
 * Whether the latest material confirm was made while the message was
 * already with the dentist and no message has been sent since, so the
 * message the dentist has does not include it.
 */
function confirmedAfterSend(c: RxCase): boolean {
  const latest = [...c.events].reverse()
  const confirm = latest.find(isRxConfirmed)
  if (!confirm || !RECORD_ONLY.includes(confirm.toStatus)) return false
  const send = latest.find(
    (e) => e.toStatus === 'AWAITING_DECISION' && e.fromStatus !== e.toStatus,
  )
  return send === undefined || confirm.seq > send.seq
}

function RecordOnlyNote() {
  return (
    <p className="muted">
      Recorded for the lab; the message already sent to the dentist is not
      changed.
    </p>
  )
}

/**
 * Whether the technician can confirm the material now: in Rx review, on a
 * passed case whose guarantee waits on the Rx, or while the case waits and
 * its Rx still has an open material question.
 */
function canConfirm(c: RxCase): boolean {
  if (c.status === 'RX_REVIEW') return true
  if (c.status === 'QC_PASSED') return c.guaranteeStatus === 'PENDING_RX'
  if (!WAITING.includes(c.status) || !c.rx) return false
  return (
    c.rx.confirmedBy === null &&
    c.materialSource !== 'TECHNICIAN' &&
    c.rx.merge.issues.some((i) => i.field === 'material')
  )
}

/** A merged material value as a dentist reads it; null when unresolved. */
function mergedMaterialName(
  value: string | null,
  names: Rx['materialNames'],
): string | null {
  if (value === null) return null
  const known = MATERIALS.find((m) => m.mergeName === value)
  return known ? names[known.value] : value.replace(/_/g, ' ')
}

export function RxCard({ c }: { c: RxCase }) {
  const rx = c.rx
  if (!rx) {
    return (
      <section>
        <h2>Prescription</h2>
        <p className="muted">No prescription stored yet.</p>
      </section>
    )
  }
  const { merge } = rx
  const technicianMaterial = c.materialSource === 'TECHNICIAN'
  const materialValue =
    technicianMaterial && c.material
      ? rx.materialNames[c.material]
      : mergedMaterialName(merge.material.value, rx.materialNames)
  const fields: {
    name: string
    field: MergedField
    tech: boolean
    value?: string | null
  }[] = [
    {
      name: 'Material',
      field: merge.material,
      tech: technicianMaterial,
      value: materialValue,
    },
    { name: 'Shade', field: merge.shade, tech: false },
    { name: 'Tooth (FDI)', field: merge.fdi, tech: false },
  ]
  const spans = fields.flatMap((f) =>
    f.field.evidence_span ? [f.field.evidence_span] : [],
  )

  return (
    <section className="rx-card">
      <h2>Prescription</h2>
      {rx.status === 'FAILED' && (
        <p className="error">AI extraction failed; showing the form fields only.</p>
      )}
      <dl className="rx-fields">
        {fields.map(({ name, field, tech, value = field.value }) => {
          const chip = chipFor(field, tech)
          return (
            <div key={name}>
              <dt>{name}</dt>
              <dd>
                {value ?? <span className="muted">Unresolved</span>}
                {chip && <span className={`chip ${chip.className}`}>{chip.label}</span>}
              </dd>
            </div>
          )
        })}
      </dl>
      {/* After a confirm the control is gone; the note stays under Material. */}
      {technicianMaterial &&
        RECORD_ONLY.includes(c.status) &&
        confirmedAfterSend(c) && (
        <RecordOnlyNote />
      )}
      <p className="rx-notes">
        {rx.notes
          ? withOffsets(highlightSpans(rx.notes, spans, rx.materialMentions)).map(
              ({ seg, key }) =>
                seg.tooltip ? (
                  <MentionMark key={key} text={seg.text} tooltip={seg.tooltip} />
                ) : seg.highlighted ? (
                  <mark key={key}>{seg.text}</mark>
                ) : (
                  <span key={key}>{seg.text}</span>
                ),
            )
          : <span className="muted">No notes.</span>}
      </p>
      {merge.issues.length > 0 && (
        <ul className="rx-issues">
          {merge.issues.map((issue, i) =>
            issue.field === 'material' && technicianMaterial ? (
              <li key={i} className="resolved">
                Confirmed: {materialValue} · {TECHNICIAN}
              </li>
            ) : (
              <li key={i} className="error">
                {issue.text}
              </li>
            ),
          )}
        </ul>
      )}
      {canConfirm(c) && <ConfirmMaterial c={c} rx={rx} />}
    </section>
  )
}

/**
 * Each segment with a key from its offset in the notes and its text, so a
 * mention's state stays with that mention when the notes change.
 */
function withOffsets(segments: Segment[]): { seg: Segment; key: string }[] {
  let pos = 0
  return segments.map((seg) => {
    const key = `${pos}:${seg.text}`
    pos += seg.text.length
    return { seg, key }
  })
}

/**
 * A highlighted term that names a material. Its tooltip shows on hover,
 * keyboard focus and tap or click; a second tap, Enter or Space hides it
 * again, and Escape (from anywhere) or leaving it hides it.
 */
function MentionMark({ text, tooltip }: { text: string; tooltip: string }) {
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
      <mark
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
        {text}
      </mark>
      <span role="tooltip" id={id} className="rx-tooltip" hidden={!open}>
        {tooltip}
      </span>
    </span>
  )
}

function ConfirmMaterial({ c, rx }: { c: RxCase; rx: Rx }) {
  const confirm = useConfirmMaterial(c.id)
  const draftEdited = useDraftEdited()
  const [asking, setAsking] = useState(false)
  const names = rx.materialNames
  const candidates = rx.merge.candidate_materials
  const options =
    candidates.length > 0
      ? MATERIALS.filter((m) => candidates.includes(m.mergeName))
      : MATERIALS
  // A passed case was measured against its material; start from that one.
  const [material, setMaterial] = useState<Material | ''>(
    c.status === 'QC_PASSED' && c.material ? c.material : '',
  )
  // In review the confirm redrafts the message, replacing unsaved edits.
  const asksFirst = c.status === 'PENDING_REVIEW' && draftEdited
  return (
    <div className="confirm-material">
      {c.status === 'RX_REVIEW' && (
        <p className="rx-prompt">Confirm the material to finish QC.</p>
      )}
      <label>
        Material{' '}
        <select
          value={material}
          onChange={(e) => setMaterial(e.target.value as Material)}
        >
          <option value="">Select…</option>
          {options.map((m) => (
            <option key={m.value} value={m.value}>
              {names[m.value]}
            </option>
          ))}
        </select>
      </label>
      {asking ? (
        <DiscardConfirm
          question="Confirming the material redrafts the message. Discard your edits?"
          confirmLabel="Discard and confirm"
          onConfirm={() => {
            setAsking(false)
            if (material) confirm.mutate(material)
          }}
          onCancel={() => setAsking(false)}
          disabled={confirm.isPending}
        />
      ) : (
        <button
          type="button"
          disabled={material === '' || confirm.isPending}
          onClick={() => {
            if (!material) return
            if (asksFirst) setAsking(true)
            else confirm.mutate(material)
          }}
        >
          {confirm.isPending ? 'Confirming…' : 'Confirm material'}
        </button>
      )}
      {RECORD_ONLY.includes(c.status) && <RecordOnlyNote />}
      {confirm.error && <p className="error">{confirm.error.message}</p>}
    </div>
  )
}
