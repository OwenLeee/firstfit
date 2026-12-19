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
import { useReturnFocus } from '../decisions/return-focus'
import { isRxConfirmed } from '../format'
import { Tooltip } from '../Tooltip'
import { Glyph } from '../ui/Glyph'
import { highlightSpans, type Segment } from './highlight'

/** The parts of a case the Rx card reads. */
export type RxCase = Pick<
  CaseDetail,
  | 'id'
  | 'status'
  | 'guaranteeStatus'
  | 'toothFdi'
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

/** Statuses where the case waits on the dentist; a confirm is only recorded. */
const WITH_DENTIST: CaseDetail['status'][] = ['AWAITING_DECISION', 'ON_HOLD']

/** Statuses after the dentist answered; a confirm is only recorded. */
const ANSWERED: CaseDetail['status'][] = ['READY_FOR_DESIGN', 'FOLLOW_UP']

/** A confirm there is only recorded; any request already sent stays. */
const RECORD_ONLY: CaseDetail['status'][] = [...WITH_DENTIST, ...ANSWERED]

/** Statuses where a confirm is taken without QC deciding anything. */
const WAITING: CaseDetail['status'][] = ['PENDING_REVIEW', ...RECORD_ONLY]

/** The latest event that sent a message to the dentist, if any. */
function lastSend(c: RxCase): RxCase['events'][number] | undefined {
  return [...c.events]
    .reverse()
    .find((e) => e.toStatus === 'AWAITING_DECISION' && e.fromStatus !== e.toStatus)
}

/**
 * Whether a confirm now leaves a message already sent to the dentist as it
 * was: while the case waits on the dentist, or once they answered one.
 */
function messageWasSent(c: RxCase): boolean {
  return WITH_DENTIST.includes(c.status) || lastSend(c) !== undefined
}

/**
 * Whether the latest Rx confirm was made while the message was
 * already with the dentist and no message has been sent since, so the
 * message the dentist has does not include it.
 */
function confirmedAfterSend(c: RxCase): boolean {
  const confirm = [...c.events].reverse().find(isRxConfirmed)
  if (!confirm || !RECORD_ONLY.includes(confirm.toStatus)) return false
  const send = lastSend(c)
  if (send === undefined) return WITH_DENTIST.includes(confirm.toStatus)
  return confirm.seq > send.seq
}

const FIELD_WORDS: Record<Rx['confirmFields'][number], string> = {
  material: 'material',
  fdi: 'tooth',
  shade: 'shade',
}

/** "a", "a and b", "a, b and c". */
function list(words: string[]): string {
  return words.length < 2
    ? words.join('')
    : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
}

/**
 * The one line asking for the open fields once the dentist has answered,
 * e.g. "Confirm the material and shade before design starts." It asks the
 * technician; design is not blocked.
 */
function designPrompt(open: Rx['confirmFields']): string {
  return `Confirm the ${list(open.map((f) => FIELD_WORDS[f]))} before design starts.`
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

export function RxCard({ c }: { c: RxCase }) {
  const rx = c.rx
  if (!rx) {
    return (
      <section className="rx-card" aria-labelledby="rx-h">
        <RxHead />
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
      : rx.mergedMaterialName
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
    <section className="rx-card" aria-labelledby="rx-h">
      <RxHead />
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
        !canConfirm(c) &&
        RECORD_ONLY.includes(c.status) &&
        confirmedAfterSend(c) && (
        <RecordOnlyNote />
      )}
      <figure className="rx-quote">
        <figcaption>Notes, as written</figcaption>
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
      </figure>
      {merge.issues.length > 0 && (
        <ul className="rx-issues">
          {/* The API words a settled issue as what was confirmed. */}
          {merge.issues.map((issue, i) => (
            <li key={i} className={issue.settled ? 'resolved' : 'error'}>
              <Glyph name={issue.settled ? 'check' : 'diamond'} />
              <span>{issue.text}</span>
            </li>
          ))}
        </ul>
      )}
      {canConfirm(c) && <ConfirmRx c={c} rx={rx} />}
    </section>
  )
}

function RxHead() {
  return (
    <div className="sec-h">
      <h2 id="rx-h">Prescription</h2>
      <span className="meta">Portal form and free-text notes</span>
    </div>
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
 * The Rx confirm: an input for each field still in question, and one button
 * that sends the ones the technician filled (at least one; in Rx review the
 * material, which QC needs). Fields left empty stay open for a later confirm.
 */
function ConfirmRx({ c, rx }: { c: RxCase; rx: Rx }) {
  const confirm = useConfirmRx(c.id)
  const draftEdited = useDraftEdited()
  const [asking, setAsking] = useState(false)
  const confirmButton = useReturnFocus<HTMLButtonElement>(asking)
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
  const [tooth, setTooth] = useState(false)
  const [shade, setShade] = useState('')

  /** The filled fields, or null when the confirm can't be sent yet. */
  function fields(): RxConfirmFields | null {
    const out: RxConfirmFields = {}
    if (open.includes('material') && material) out.material = material
    // Only the scanned tooth can be confirmed here.
    if (open.includes('fdi') && tooth) out.toothFdi = c.toothFdi
    if (open.includes('shade') && shade.trim()) out.shade = shade.trim()
    if (c.status === 'RX_REVIEW' && !out.material) return null
    return Object.keys(out).length > 0 ? out : null
  }
  const ready = fields()

  // In review the confirm redrafts the message, replacing unsaved edits.
  const asksFirst = c.status === 'PENDING_REVIEW' && draftEdited
  return (
    <div className="confirm-rx">
      {c.status === 'RX_REVIEW' && (
        <p className="rx-prompt">Confirm the material to finish QC.</p>
      )}
      {ANSWERED.includes(c.status) && (
        <p className="rx-prompt">{designPrompt(open)}</p>
      )}
      {open.includes('material') && (
        <span className="field">
          <label htmlFor={ids.material}>Material</label>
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
        <span className="tooth-confirm">
          <input
            id={ids.tooth}
            type="checkbox"
            checked={tooth}
            onChange={(e) => setTooth(e.target.checked)}
          />
          <label htmlFor={ids.tooth}>
            Confirm tooth {c.toothFdi} (the scanned tooth)
          </label>
          <span className="muted">
            If the dentist meant another tooth, check with the dentist; the
            guarantee stays pending.
          </span>
        </span>
      )}
      {open.includes('shade') && (
        <span className="field">
          <label htmlFor={ids.shade}>Shade</label>
          <input
            id={ids.shade}
            type="text"
            value={shade}
            maxLength={rx.shadeMaxLength}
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
          ref={confirmButton}
          type="button"
          className="btn btn--primary"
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
      {RECORD_ONLY.includes(c.status) && messageWasSent(c) && <RecordOnlyNote />}
      {confirm.error && (
        <p className="error" role="alert">
          {confirm.error.message}
        </p>
      )}
    </div>
  )
}
