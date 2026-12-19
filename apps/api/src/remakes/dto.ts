import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ChainStatusDto, QcFindingDto } from '../cases/finding-dto.js';
import {
  DecidedBy,
  DecisionChoice,
  GuaranteeStatus,
  GuaranteeSuggestion,
  RemakeOutcome,
  RemakeReason,
} from '../generated/prisma/enums.js';
import { NAME_MAX_LENGTH, NOTE_MAX_LENGTH } from '../text-limits.js';

const REASON_GROUPS = ['clearance', 'fracture', 'other'];

export class ShipRequestDto {
  @ApiProperty({
    type: String,
    minLength: 1,
    maxLength: NAME_MAX_LENGTH,
    description: 'Who shipped the case',
  })
  shippedBy: string;
}

export class ShipResultDto {
  @ApiProperty({ type: String, format: 'date-time' })
  shippedAt: string;
}

export class LogRemakeRequestDto {
  @ApiProperty({ enum: RemakeReason, enumName: 'RemakeReason' })
  reason: RemakeReason;

  @ApiPropertyOptional({
    type: String,
    format: 'date',
    description:
      "The day the dentist asked for the remake, YYYY-MM-DD in the lab's time zone; today when left out. Neither after today nor before the day the case shipped",
  })
  requestedOn?: string;

  @ApiPropertyOptional({ type: String, maxLength: NOTE_MAX_LENGTH })
  note?: string;

  @ApiProperty({
    type: String,
    minLength: 1,
    maxLength: NAME_MAX_LENGTH,
    description: 'Who logged the remake',
  })
  loggedBy: string;
}

export class LogRemakeResultDto {
  @ApiProperty({ type: String, format: 'uuid' })
  remakeId: string;
}

export class RemakeDecisionRequestDto {
  @ApiProperty({ enum: RemakeOutcome, enumName: 'RemakeOutcome' })
  outcome: RemakeOutcome;

  @ApiPropertyOptional({
    type: 'integer',
    minimum: 1,
    maximum: 100,
    nullable: true,
    description:
      'Percent of the remake charged: required with CHARGED_PER_POLICY, absent or null with every other outcome. A rate other than the suggested one differs from the suggestion and needs a note',
  })
  chargeRatePct?: number | null;

  @ApiPropertyOptional({
    type: String,
    maxLength: NOTE_MAX_LENGTH,
    description:
      'Why; required when the decision differs from the suggestion or the suggestion is that the technician judges',
  })
  note?: string;

  @ApiProperty({
    type: String,
    minLength: 1,
    maxLength: NAME_MAX_LENGTH,
    description: 'Who decided',
  })
  decidedBy: string;
}

/** The lab's record of a follow-up call that ended in Proceed as is. */
export class FollowUpRecordDto {
  @ApiProperty({ type: String })
  recordedBy: string;

  @ApiProperty({ type: String, format: 'date-time' })
  recordedAt: string;

  @ApiProperty({ type: String })
  note: string;
}

/** What the suggestion was computed from, as stored when the remake was logged. */
export class SuggestionBasisDto {
  @ApiProperty({ type: String, enum: REASON_GROUPS, enumName: 'ReasonGroup' })
  reasonGroup: 'clearance' | 'fracture' | 'other';

  @ApiProperty({
    enum: GuaranteeStatus,
    enumName: 'GuaranteeStatus',
    nullable: true,
    description: 'The guarantee status recorded when the case shipped',
  })
  shippedGuaranteeStatus: GuaranteeStatus | null;

  @ApiProperty({
    type: Boolean,
    description: 'Whether the case has a measured QC run',
  })
  hasQcRecord: boolean;

  @ApiProperty({
    enum: DecisionChoice,
    enumName: 'DecisionChoice',
    nullable: true,
  })
  dentistChoice: DecisionChoice | null;

  @ApiProperty({ enum: DecidedBy, enumName: 'DecidedBy', nullable: true })
  decidedBy: DecidedBy | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: string | null;

  @ApiProperty({ type: Number, nullable: true })
  minClearanceMm: number | null;

  @ApiProperty({
    type: FollowUpRecordDto,
    nullable: true,
    description:
      'Set when the lab recorded Proceed as is after a follow-up call; the only record of that choice is the lab note',
  })
  followUp: FollowUpRecordDto | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'The event at which the case log failed verification when the remake was logged; null when it verified. A failed log leaves a clearance remake to the technician',
  })
  logBrokenAtSeq: number | null;
}

export class RemakeSuggestionDto {
  @ApiProperty({ enum: GuaranteeSuggestion, enumName: 'GuaranteeSuggestion' })
  kind: GuaranteeSuggestion;

  @ApiProperty({
    type: 'integer',
    nullable: true,
    description:
      'Percent of the remake charged; set for CHARGE_PER_POLICY only',
  })
  chargeRatePct: number | null;

  @ApiProperty({ type: SuggestionBasisDto })
  basis: SuggestionBasisDto;
}

export class RemakeDecisionDto {
  @ApiProperty({ enum: RemakeOutcome, enumName: 'RemakeOutcome' })
  outcome: RemakeOutcome;

  @ApiProperty({ type: 'integer', nullable: true })
  chargeRatePct: number | null;

  @ApiProperty({
    type: Boolean,
    description: 'Whether the decision differs from the suggestion',
  })
  override: boolean;

  @ApiProperty({ type: String, nullable: true })
  note: string | null;

  @ApiProperty({ type: String })
  decidedBy: string;

  @ApiProperty({ type: String, format: 'date-time' })
  decidedAt: string;
}

/** The QC run the remake's evidence comes from. */
export class RemakeQcRunDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id: string;

  @ApiProperty({ type: 'integer' })
  attempt: number;

  @ApiProperty({ type: Number, nullable: true })
  minClearanceMm: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      "The minimum (mm) the run was measured against: its clearance finding's, else the case's",
  })
  thresholdMm: number | null;
}

/** What the dentist was asked and answered. */
export class RemakeDentistDecisionDto {
  @ApiProperty({ enum: DecisionChoice, enumName: 'DecisionChoice' })
  choice: DecisionChoice;

  @ApiProperty({ enum: DecidedBy, enumName: 'DecidedBy', nullable: true })
  decidedBy: DecidedBy | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decidedAt: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  sentAt: string | null;

  @ApiProperty({ type: String, nullable: true })
  subject: string | null;

  @ApiProperty({ type: String, nullable: true })
  body: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The hash recorded when the message was sent',
  })
  hash: string | null;
}

/** What was measured, asked and decided for the original case. */
export class RemakeEvidenceDto {
  @ApiProperty({
    type: RemakeQcRunDto,
    nullable: true,
    description: 'Null when the case has no measured QC run',
  })
  qcRun: RemakeQcRunDto | null;

  @ApiProperty({ type: [QcFindingDto] })
  findings: QcFindingDto[];

  @ApiProperty({ type: RemakeDentistDecisionDto, nullable: true })
  dentistDecision: RemakeDentistDecisionDto | null;

  @ApiProperty({ type: FollowUpRecordDto, nullable: true })
  followUp: FollowUpRecordDto | null;

  @ApiProperty({
    enum: GuaranteeStatus,
    enumName: 'GuaranteeStatus',
    nullable: true,
  })
  shippedGuaranteeStatus: GuaranteeStatus | null;

  @ApiProperty({
    type: ChainStatusDto,
    description: 'The case log check, the same one the case page shows',
  })
  chain: ChainStatusDto;
}

export class RemakeViewDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id: string;

  @ApiProperty({ enum: RemakeReason, enumName: 'RemakeReason' })
  reason: RemakeReason;

  @ApiProperty({
    type: String,
    example: 'Too thin or perforated after adjustment',
  })
  reasonLabel: string;

  @ApiProperty({ type: String, enum: REASON_GROUPS, enumName: 'ReasonGroup' })
  reasonGroup: 'clearance' | 'fracture' | 'other';

  @ApiProperty({ type: String, format: 'date' })
  requestedOn: string;

  @ApiProperty({ type: String })
  note: string;

  @ApiProperty({ type: String })
  loggedBy: string;

  @ApiProperty({ type: String, format: 'date-time' })
  loggedAt: string;

  @ApiProperty({ type: RemakeSuggestionDto })
  suggestion: RemakeSuggestionDto;

  @ApiProperty({
    type: 'integer',
    description:
      "The lab's policy rate (percent) for a remake the guarantee excludes",
  })
  policyChargeRatePct: number;

  @ApiProperty({
    type: RemakeDecisionDto,
    nullable: true,
    description: "The lab's decision; null until it is recorded",
  })
  decision: RemakeDecisionDto | null;

  @ApiProperty({ type: RemakeEvidenceDto })
  evidence: RemakeEvidenceDto;
}

export { WrongStatusDto } from '../case-steps.js';
