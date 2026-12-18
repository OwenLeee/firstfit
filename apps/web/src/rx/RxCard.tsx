import { useId, useState } from 'react'
import {
  type CaseDetail,
  type Material,
  type RxConfirmFields,
  type RxMaterialName,
  useConfirmRx,
} from '../api'
import { DiscardConfirm } from '../decisions/DiscardConfirm'
import { useDraftEdited } from '../decisions/draft-edits'
import { isRxConfirmed } from '../format'
import { Tooltip } from '../Tooltip'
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

/** Who set a field when a technician confirmed it. */
const TECHNICIAN = 'Technician'

/** The API's cap on a confirmed shade (ConfirmRxDto.shade maxLength). */
const SHADE_MAX_LENGTH = 16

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
 * Whether the latest Rx confirm was made while the message was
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
 * Whether the technician can confirm the Rx now: in Rx review, on a passed
 * case whose guarantee waits on the Rx, or while the case waits, as long as
 * the Rx has a field the API asks a confirm for.
 */
function canConfirm(c: RxCase): boolean {
  if (!c.rx || c.rx.confirmFields.length === 0) return false
  if (c.status === 'RX_REVIEW') return true
  if (c.status === 'QC_PASSED') return c.guaranteeStatus === 'PENDING_RX'
  return WAITING.includes(c.status)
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
  const confirmed = rx.confirmedFields ?? {}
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
    confirmed.shade === undefined
      ? { name: 'Shade', field: merge.shade, tech: false }
      : { name: 'Shade', field: merge.shade, tech: true, value: confirmed.shade },
    confirmed.toothFdi === undefined
      ? { name: 'Tooth (FDI)', field: merge.fdi, tech: false }
      : {
          name: 'Tooth (FDI)',
          field: merge.fdi,
          tech: true,
          value: String(confirmed.toothFdi),
        },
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
      {/* After a confirm the control is gone; the note stays under the fields. */}
      {rx.confirmedBy !== null &&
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
          {/* The API words a settled issue as what was confirmed. */}
          {merge.issues.map((issue, i) => (
            <li key={i} className={issue.settled ? 'resolved' : 'error'}>
              {issue.text}
            </li>
          ))}
        </ul>
      )}
      {canConfirm(c) && <ConfirmRx c={c} rx={rx} />}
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

/** A highlighted term that names a material, with its tooltip. */
function MentionMark({ text, tooltip }: { text: string; tooltip: string }) {
  return (
    <Tooltip as="mark" tooltip={tooltip}>
      {text}
    </Tooltip>
  )
}

/**
 * One confirm for every open question on the Rx: an input for each field the
 * API asks for, and one button that sends them together.
 */
function ConfirmRx({ c, rx }: { c: RxCase; rx: Rx }) {
  const confirm = useConfirmRx(c.id)
  const draftEdited = useDraftEdited()
  const [asking, setAsking] = useState(false)
  const ids = { material: useId(), tooth: useId(), shade: useId() }
  const open = rx.confirmFields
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
  const [tooth, setTooth] = useState('')
  const [shade, setShade] = useState('')

  /** The confirm's fields, or null while an open one is still empty. */
  function fields(): RxConfirmFields | null {
    const out: RxConfirmFields = {}
    if (open.includes('material')) {
      if (!material) return null
      out.material = material
    }
    if (open.includes('fdi')) {
      if (!tooth) return null
      out.toothFdi = Number(tooth)
    }
    if (open.includes('shade')) {
      if (!shade.trim()) return null
      out.shade = shade.trim()
    }
    return out
  }
  const ready = fields()

  // In review the confirm redrafts the message, replacing unsaved edits.
  const asksFirst = c.status === 'PENDING_REVIEW' && draftEdited
  const onlyMaterial = open.length === 1 && open[0] === 'material'
  return (
    <div className="confirm-rx">
      {c.status === 'RX_REVIEW' && (
        <p className="rx-prompt">
          {onlyMaterial
            ? 'Confirm the material to finish QC.'
            : 'Confirm the Rx to finish QC.'}
        </p>
      )}
      {open.includes('material') && (
        <span>
          <label htmlFor={ids.material}>Material</label>{' '}
          <select
            id={ids.material}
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
        </span>
      )}
      {open.includes('fdi') && (
        <span>
          <label htmlFor={ids.tooth}>Tooth</label>{' '}
          <select
            id={ids.tooth}
            value={tooth}
            onChange={(e) => setTooth(e.target.value)}
          >
            <option value="">Select…</option>
            {rx.teeth.map((t) => (
              <option key={t} value={String(t)}>
                {t}
              </option>
            ))}
          </select>
        </span>
      )}
      {open.includes('shade') && (
        <span>
          <label htmlFor={ids.shade}>Shade</label>{' '}
          <input
            id={ids.shade}
            type="text"
            value={shade}
            maxLength={SHADE_MAX_LENGTH}
            onChange={(e) => setShade(e.target.value)}
          />
        </span>
      )}
      {asking ? (
        <DiscardConfirm
          question="Confirming the Rx redrafts the message. Discard your edits?"
          confirmLabel="Discard and confirm"
          onConfirm={() => {
            setAsking(false)
            if (ready) confirm.mutate(ready)
          }}
          onCancel={() => setAsking(false)}
          disabled={confirm.isPending}
        />
      ) : (
        <button
          type="button"
          disabled={ready === null || confirm.isPending}
          onClick={() => {
            if (!ready) return
            if (asksFirst) setAsking(true)
            else confirm.mutate(ready)
          }}
        >
          {confirm.isPending ? 'Confirming…' : 'Confirm Rx'}
        </button>
      )}
      {RECORD_ONLY.includes(c.status) && <RecordOnlyNote />}
      {confirm.error && <p className="error">{confirm.error.message}</p>}
    </div>
  )
}
