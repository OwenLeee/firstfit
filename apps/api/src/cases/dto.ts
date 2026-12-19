import {
  ApiProperty,
  ApiPropertyOptional,
  type ApiPropertyOptions,
} from '@nestjs/swagger';
import { CaseDecisionDto } from '../decisions/dto.js';
import { SHADE_MAX_LENGTH } from '../rx/confirm-fields.js';
import { PAGE_SIZE_MAX } from './case-list-query.js';
import { REVIEW_STATUSES } from './case-state.js';
import {
  ApprovalMode,
  CaseStatus,
  FieldSource,
  GuaranteeStatus,
  Material,
  QcFindingType,
  RxExtractionStatus,
  Severity,
} from '../generated/prisma/enums.js';

export type Point3 = [number, number, number];

export const point3: ApiPropertyOptions = {
  type: [Number],
  minItems: 3,
  maxItems: 3,
  description: 'x, y, z in millimetres, in the prep mesh frame',
};

/** The lowest and highest threshold (mm) a material could still take. */
export class ThresholdRangeDto {
  @ApiProperty({ type: Number })
  min: number;

  @ApiProperty({ type: Number })
  max: number;
}

export class CaseSummaryDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id: string;

  @ApiProperty({ enum: CaseStatus, enumName: 'CaseStatus' })
  status: CaseStatus;

  @ApiProperty({ type: 'integer', description: 'FDI tooth number' })
  toothFdi: number;

  @ApiProperty({ type: String })
  doctorName: string;

  @ApiProperty({ enum: GuaranteeStatus, enumName: 'GuaranteeStatus' })
  guaranteeStatus: GuaranteeStatus;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Minimum clearance (mm) of the latest QC run; null until it is measured',
  })
  minClearanceMm: number | null;

  @ApiProperty({
    type: Number,
    description: 'Clearance threshold (mm) applied to this case',
  })
  thresholdMm: number;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Set when the QC job failed for good; the case can be retried',
  })
  qcError: string | null;

  @ApiProperty({
    enum: ApprovalMode,
    enumName: 'ApprovalMode',
    nullable: true,
    description: 'How the latest decision request was approved; null if none',
  })
  approvalMode: ApprovalMode | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;

  @ApiProperty({
    type: ThresholdRangeDto,
    nullable: true,
    description:
      "While the material is unresolved (the case has none and the Rx resolved none) and QC has applied no threshold (Rx review, or QC still running for such a case), the range of the lab's thresholds for the candidate materials, or for every material when there are no candidates; null otherwise",
  })
  thresholdRangeMm: ThresholdRangeDto | null;
}

/** One page of the case list, with the counts the list's tabs show. */
export class CasePageDto {
  @ApiProperty({
    type: [CaseSummaryDto],
    description:
      'The cases on this page, newest first (by creation time, then by id); empty past the last page',
  })
  items: CaseSummaryDto[];

  @ApiProperty({
    type: 'integer',
    minimum: 0,
    description: 'Number of cases in the requested view and status',
  })
  total: number;

  @ApiProperty({
    type: 'integer',
    minimum: 1,
    description: 'This page, from 1',
  })
  page: number;

  @ApiProperty({
    type: 'integer',
    minimum: 1,
    maximum: PAGE_SIZE_MAX,
    description: 'Cases per page',
  })
  pageSize: number;

  @ApiProperty({
    type: 'integer',
    minimum: 0,
    description: `Number of cases that need review (${REVIEW_STATUSES.join(', ')}) in the whole list, whatever the view`,
  })
  reviewTotal: number;
}

export class RxFindingDetailDto {
  @ApiProperty({ type: String, enum: ['material', 'shade', 'fdi'] })
  field: string;

  @ApiProperty({ type: String })
  message: string;
}

export class QcFindingDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id: string;

  @ApiProperty({ enum: QcFindingType, enumName: 'QcFindingType' })
  type: QcFindingType;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Measured value (mm); null for findings that measure nothing',
  })
  measuredMm: number | null;

  @ApiProperty({ type: Number, nullable: true })
  thresholdMm: number | null;

  @ApiProperty({ enum: Severity, enumName: 'Severity' })
  severity: Severity;

  @ApiProperty({
    ...point3,
    nullable: true,
    description:
      'Location (mm, prep mesh frame); null for findings without a location',
  })
  point: Point3 | null;

  @ApiProperty({
    type: RxFindingDetailDto,
    nullable: true,
    description:
      "The Rx field and the engine's own wording of what is wrong with it, kept as stored; not for display. Null for clearance",
  })
  detail: RxFindingDetailDto | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'An Rx finding in plain words for the lab, as the Rx card words its issue, e.g. "The form says lithium disilicate (e.max) but the notes say zirconia."; null for clearance',
  })
  text: string | null;
}

export class RoiDto {
  @ApiProperty(point3)
  center: Point3;

  @ApiProperty({ type: Number })
  radius_mm: number;
}

export class QcRunSummaryDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id: string;

  @ApiProperty({
    type: 'integer',
    description: '1 for the first run, +1 per rescan',
  })
  attempt: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Minimum clearance (mm); null until the run is measured',
  })
  minClearanceMm: number | null;
}

export class CaseEventDto {
  @ApiProperty({ type: 'integer' })
  seq: number;

  @ApiProperty({ enum: CaseStatus, enumName: 'CaseStatus', nullable: true })
  fromStatus: CaseStatus | null;

  @ApiProperty({ enum: CaseStatus, enumName: 'CaseStatus' })
  toStatus: CaseStatus;

  @ApiProperty({ type: String })
  actor: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description:
      'Event details. `kind: "rx_confirmed"` marks a technician confirming the Rx without a status change (same status before and after), with `fields` (what the confirm gave: `material`, `toothFdi`, `shade`, each only when confirmed) and `material` when the material was confirmed; on a passed case also `guarantee`, in PENDING_REVIEW with a confirmed material also `threshold_mm`. A confirm in RX_REVIEW is the QC result event, with `fields`, `material` and `confirmed_by`',
  })
  payload: Record<string, unknown>;

  @ApiProperty({
    type: String,
    description: 'sha256 hex of the previous event (genesis: 64 zeros)',
  })
  prevHash: string;

  @ApiProperty({ type: String, description: 'sha256 hex of this event' })
  hash: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string;
}

export class ChainStatusDto {
  @ApiProperty({ type: Boolean })
  valid: boolean;

  @ApiProperty({ type: 'integer', nullable: true })
  brokenAtSeq: number | null;
}

export class CaseTimelineStepDto {
  @ApiProperty({ type: String, description: 'Unique within the timeline' })
  key: string;

  @ApiProperty({ type: String, example: 'QC done (rescan)' })
  label: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the step happened; null while it is still waiting',
  })
  at: string | null;

  @ApiPropertyOptional({
    type: 'integer',
    description: 'The QC run the step belongs to, 1 for the first scan',
  })
  runNumber?: number;
}

const ENGINE_MATERIAL_NAMES = [
  'zirconia',
  'lithium_disilicate',
  'pfm',
  'full_metal',
  'other',
] as const;
type EngineMaterialName = (typeof ENGINE_MATERIAL_NAMES)[number];

/** One Rx field after merging the structured form with the notes. */
export class RxMergedFieldDto {
  @ApiProperty({ type: String, nullable: true })
  value: string | null;

  @ApiProperty({
    enum: ['structured', 'llm', 'none'],
    enumName: 'RxFieldSource',
    description: 'Where the value came from; none when it is unresolved',
  })
  source: 'structured' | 'llm' | 'none';

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Exact substring of the notes the value was read from',
  })
  evidence_span: string | null;

  @ApiProperty({ type: Number, nullable: true, description: '0 to 1' })
  confidence: number | null;
}

export class RxIssueDto {
  @ApiProperty({
    enum: ['rx_missing', 'rx_conflict', 'rx_low_confidence'],
    enumName: 'RxIssueType',
  })
  type: 'rx_missing' | 'rx_conflict' | 'rx_low_confidence';

  @ApiProperty({ enum: ['material', 'fdi', 'shade'], enumName: 'RxField' })
  field: 'material' | 'fdi' | 'shade';

  @ApiProperty({
    type: String,
    description: "The engine's own wording, kept as stored; not for display",
  })
  detail: string;

  @ApiProperty({
    type: String,
    description:
      'The issue in plain words for the lab, with materials named as a dentist reads them, e.g. "The form says lithium disilicate (e.max) but the notes say zirconia." Once settled, what the technician confirmed, e.g. "Confirmed: Zirconia · Technician"',
  })
  text: string;

  @ApiProperty({
    type: Boolean,
    description:
      'Whether a technician settled the issue: by confirming the Rx, or for a material issue by setting the material',
  })
  settled: boolean;
}

/** The engine's merge result, verbatim (engine material names, lowercase). */
export class RxMergeDto {
  @ApiProperty({ type: RxMergedFieldDto })
  material: RxMergedFieldDto;

  @ApiProperty({ type: RxMergedFieldDto })
  shade: RxMergedFieldDto;

  @ApiProperty({ type: RxMergedFieldDto })
  fdi: RxMergedFieldDto;

  @ApiProperty({
    enum: ENGINE_MATERIAL_NAMES,
    enumName: 'RxMaterialName',
    nullable: true,
  })
  resolved_material: EngineMaterialName | null;

  @ApiProperty({
    enum: ENGINE_MATERIAL_NAMES,
    enumName: 'RxMaterialName',
    isArray: true,
    description: 'Materials still possible; empty means any',
  })
  candidate_materials: EngineMaterialName[];

  @ApiProperty({ type: [RxIssueDto] })
  issues: RxIssueDto[];
}

/** A term in the Rx notes that names a material. */
export class RxMaterialMentionDto {
  @ApiProperty({ enum: ENGINE_MATERIAL_NAMES, enumName: 'RxMaterialName' })
  material: EngineMaterialName;

  @ApiProperty({
    type: String,
    description:
      'The material as a label on its own (the vocabulary name, capitalised), e.g. "Lithium disilicate (e.max)"',
  })
  materialName: string;

  @ApiProperty({
    type: String,
    description:
      'What to show when the term is pointed at, capitalised: an abbreviation\'s expansion (e.g. "Full-contour zirconia" for "FCZ"), otherwise the material label',
  })
  tooltip: string;

  @ApiProperty({
    type: String,
    description: 'The term as written in the notes',
  })
  text: string;

  @ApiProperty({
    type: 'integer',
    description:
      'Offset of the first character in the notes, in Unicode code points',
  })
  start: number;

  @ApiProperty({
    type: 'integer',
    description: 'Offset after the last character, in Unicode code points',
  })
  end: number;
}

/** Each material as a label on its own, from the engine's vocabulary. */
export class MaterialNamesDto {
  @ApiProperty({ type: String })
  ZIRCONIA: string;

  @ApiProperty({ type: String })
  LITHIUM_DISILICATE: string;

  @ApiProperty({ type: String })
  PFM: string;

  @ApiProperty({ type: String })
  FULL_METAL: string;

  @ApiProperty({ type: String })
  OTHER: string;
}

/** What a technician's Rx confirm gave; each field only when it was confirmed. */
export class RxConfirmedFieldsDto {
  @ApiPropertyOptional({ enum: Material, enumName: 'Material' })
  material?: Material;

  @ApiPropertyOptional({ type: 'integer', description: 'FDI tooth number' })
  toothFdi?: number;

  @ApiPropertyOptional({ type: String })
  shade?: string;
}

export class CaseRxDto {
  @ApiProperty({ type: String, description: 'Free-text Rx notes as submitted' })
  notes: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'Structured Rx fields as submitted',
  })
  structured: Record<string, unknown>;

  @ApiProperty({ enum: RxExtractionStatus, enumName: 'RxExtractionStatus' })
  status: RxExtractionStatus;

  @ApiProperty({ type: String, description: 'mock or live' })
  mode: string;

  @ApiProperty({ type: String, nullable: true })
  model: string | null;

  @ApiProperty({ type: 'integer' })
  latencyMs: number;

  @ApiProperty({
    type: RxMergeDto,
    description:
      "The engine's merge of structured and extracted fields: per-field value, source and evidence span, resolved and candidate materials, issues",
  })
  merge: RxMergeDto;

  @ApiProperty({
    type: [RxMaterialMentionDto],
    description:
      "Every term in the notes that names a material, in order, from the engine's material vocabulary",
  })
  materialMentions: RxMaterialMentionDto[];

  @ApiProperty({
    type: MaterialNamesDto,
    description:
      'Every material as a label on its own (the vocabulary name, capitalised), e.g. LITHIUM_DISILICATE is "Lithium disilicate (e.max)", for naming merged values and confirm choices',
  })
  materialNames: MaterialNamesDto;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The merged material value as a label on its own, e.g. "Zirconia"; a value outside the vocabulary is shown with spaces, capitalised. Null when the merge left the material unresolved',
  })
  mergedMaterialName: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Technician who confirmed the Rx, if one did',
  })
  confirmedBy: string | null;

  @ApiProperty({
    type: RxConfirmedFieldsDto,
    nullable: true,
    description:
      'What the confirm gave for each field it settled; null before a confirm (and for a confirm recorded before the fields were kept)',
  })
  confirmedFields: RxConfirmedFieldsDto | null;

  @ApiProperty({
    enum: ['material', 'fdi', 'shade'],
    enumName: 'RxField',
    isArray: true,
    description:
      'The fields a confirm may give now, in the order material, fdi (the tooth), shade: each field with an open issue, and in RX_REVIEW always the material (required there). A confirm gives at least one; the rest stay open for a later confirm. Empty when the Rx has no open question',
  })
  confirmFields: ('material' | 'fdi' | 'shade')[];

  @ApiProperty({
    type: 'integer',
    description:
      'The longest shade a confirm takes, after trimming (the confirm body `shade` maxLength)',
  })
  shadeMaxLength: number;
}

export class ConfirmRxDto {
  @ApiPropertyOptional({
    enum: Material,
    enumName: 'Material',
    description:
      'The confirmed material. Given only when the material has an open question, or in RX_REVIEW, where it is required',
  })
  material?: Material;

  @ApiPropertyOptional({
    type: 'integer',
    description:
      "The confirmed tooth: only the case's tooth, the one the scan was measured on, is taken (any other FDI number is 400; a number outside 11-18, 21-28, 31-38, 41-48 too). Given only when the tooth has an open question",
  })
  toothFdi?: number;

  @ApiPropertyOptional({
    type: String,
    minLength: 1,
    maxLength: SHADE_MAX_LENGTH,
    description:
      'The confirmed shade, e.g. "A2"; trimmed, then 1 to 16 characters. Given only when the shade has an open question',
  })
  shade?: string;

  @ApiProperty({ type: String, description: 'Name of the technician' })
  confirmedBy: string;
}

export class RxConfirmResultDto {
  @ApiProperty({ enum: CaseStatus, enumName: 'CaseStatus' })
  status: CaseStatus;

  @ApiProperty({
    enum: Material,
    enumName: 'Material',
    nullable: true,
    description:
      "The case's material after the confirm: the confirmed one, or the one it already had when the material was not in question",
  })
  material: Material | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Threshold (mm) now applied; for a confirm recorded while the dentist decides or the case is on hold, the threshold the case already had',
  })
  thresholdMm: number | null;
}

export class CaseDetailDto extends CaseSummaryDto {
  @ApiProperty({ enum: Material, enumName: 'Material', nullable: true })
  material: Material | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The material as a label on its own (the vocabulary name, capitalised), e.g. "Lithium disilicate (e.max)"; null when the case has none',
  })
  materialName: string | null;

  @ApiProperty({ enum: FieldSource, enumName: 'FieldSource', nullable: true })
  materialSource: FieldSource | null;

  @ApiProperty({
    type: CaseTimelineStepDto,
    isArray: true,
    description:
      'Steps in time order, one set per QC run, then the steps the current run is still waiting for',
  })
  timeline: CaseTimelineStepDto[];

  @ApiProperty({
    type: CaseRxDto,
    nullable: true,
    description: 'The Rx extraction; null until one is stored',
  })
  rx: CaseRxDto | null;

  @ApiProperty({
    type: RoiDto,
    description: 'Region of interest around the prep tooth',
  })
  roi: RoiDto;

  @ApiProperty({
    type: QcRunSummaryDto,
    nullable: true,
    description: 'The latest QC run; null before QC first starts',
  })
  qcRun: QcRunSummaryDto | null;

  @ApiProperty({
    type: [QcFindingDto],
    description: 'Findings of the latest QC run only',
  })
  findings: QcFindingDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "Presigned GET URL of the latest QC run's heatmap GLB; null until it is measured",
  })
  heatmapUrl: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Id of the heatmap file. Stable across requests, unlike the signed URL, so clients can tell when the mesh itself changed',
  })
  heatmapFileId: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Presigned GET URL of the opposing arch STL; null if not uploaded',
  })
  opposingUrl: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'Id of the opposing arch file. Stable across requests, unlike the signed URL',
  })
  opposingFileId: string | null;

  @ApiProperty({
    ...point3,
    nullable: true,
    description:
      "Location of the latest QC run's minimum clearance (mm, prep mesh frame), passed or flagged; null until it is measured",
  })
  minPoint: Point3 | null;

  @ApiProperty({
    type: CaseDecisionDto,
    nullable: true,
    description: 'The latest decision request; null if none was made',
  })
  decision: CaseDecisionDto | null;

  @ApiProperty({ type: [CaseEventDto] })
  events: CaseEventDto[];

  @ApiProperty({ type: ChainStatusDto })
  chain: ChainStatusDto;
}
