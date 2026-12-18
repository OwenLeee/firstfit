import { useState } from 'react'
import {
  type CaseDetail,
  type Material,
  type RxMaterialName,
  useConfirmMaterial,
} from '../api'
import { formatStatus } from '../format'
import { highlightSpans } from './highlight'

/** The parts of a case the Rx card reads. */
export type RxCase = Pick<
  CaseDetail,
  'id' | 'status' | 'guaranteeStatus' | 'material' | 'materialSource' | 'rx'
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

function chipFor(
  field: MergedField,
  technicianChosen: boolean,
): { label: string; className: string } | null {
  if (technicianChosen) return { label: 'Technician', className: 'chip-tech' }
  if (field.source === 'structured')
    return { label: 'Field', className: 'chip-field' }
  if (field.source === 'llm') return { label: 'AI', className: 'chip-ai' }
  return null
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
  const fields: { name: string; field: MergedField; tech: boolean }[] = [
    { name: 'Material', field: merge.material, tech: technicianMaterial },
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
        {fields.map(({ name, field, tech }) => {
          const chip = chipFor(field, tech)
          const value =
            name === 'Material' && technicianMaterial && c.material
              ? formatStatus(c.material)
              : field.value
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
      <p className="rx-notes">
        {rx.notes
          ? highlightSpans(rx.notes, spans).map((seg, i) =>
              seg.highlighted ? (
                <mark key={i}>{seg.text}</mark>
              ) : (
                <span key={i}>{seg.text}</span>
              ),
            )
          : <span className="muted">No notes.</span>}
      </p>
      {merge.issues.length > 0 && (
        <ul className="rx-issues">
          {merge.issues.map((issue, i) => (
            <li key={i} className="error">
              {issue.field}: {issue.detail}
            </li>
          ))}
        </ul>
      )}
      {(c.status === 'RX_REVIEW' ||
        (c.status === 'QC_PASSED' && c.guaranteeStatus === 'PENDING_RX')) && (
        <ConfirmMaterial c={c} />
      )}
    </section>
  )
}

function ConfirmMaterial({ c }: { c: RxCase }) {
  const confirm = useConfirmMaterial(c.id)
  const candidates = c.rx?.merge.candidate_materials ?? []
  const options =
    candidates.length > 0
      ? MATERIALS.filter((m) => candidates.includes(m.mergeName))
      : MATERIALS
  // A passed case was measured against its material; start from that one.
  const [material, setMaterial] = useState<Material | ''>(
    c.status === 'QC_PASSED' && c.material ? c.material : '',
  )
  return (
    <div className="confirm-material">
      <label>
        Material{' '}
        <select
          value={material}
          onChange={(e) => setMaterial(e.target.value as Material)}
        >
          <option value="">Select…</option>
          {options.map((m) => (
            <option key={m.value} value={m.value}>
              {formatStatus(m.value)}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        disabled={material === '' || confirm.isPending}
        onClick={() => material && confirm.mutate(material)}
      >
        {confirm.isPending ? 'Confirming…' : 'Confirm material'}
      </button>
      {confirm.error && <span className="error">{confirm.error.message}</span>}
    </div>
  )
}
