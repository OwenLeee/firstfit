import { ApiProperty, getSchemaPath } from '@nestjs/swagger';
import { point3, RoiDto, type Point3 } from '../cases/dto.js';
import { DecisionDraftDto } from '../decisions/dto.js';
import { DecidedBy, DecisionChoice } from '../generated/prisma/enums.js';

export class DentistDecisionDto {
  @ApiProperty({ enum: DecisionChoice, enumName: 'DecisionChoice' })
  choice: DecisionChoice;

  @ApiProperty({
    type: String,
    description: 'The chosen option\'s fixed label, e.g. "Proceed as is"',
  })
  label: string;

  @ApiProperty({ enum: DecidedBy, enumName: 'DecidedBy' })
  decidedBy: DecidedBy;

  @ApiProperty({ type: String, format: 'date-time' })
  decidedAt: string;
}

/** What every dentist link shows: whose request it is, and the link's lifetime. */
class DentistViewBaseDto {
  @ApiProperty({
    type: String,
    description: 'Short case reference (first 8 characters of the case id)',
  })
  caseRef: string;

  @ApiProperty({ type: 'integer', description: 'FDI tooth number' })
  toothFdi: number;

  @ApiProperty({ type: String })
  doctorName: string;

  @ApiProperty({ type: String, description: 'Name of the lab asking' })
  labName: string;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt: string;
}

/** A decision request, open or answered: the message and the scan it is about. */
export class DentistRequestViewDto extends DentistViewBaseDto {
  @ApiProperty({ type: DecisionDraftDto, description: 'The message as sent' })
  message: DecisionDraftDto;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Presigned GET URL of the heatmap the request is about',
  })
  heatmapUrl: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Presigned GET URL of the opposing arch STL',
  })
  opposingUrl: string | null;

  @ApiProperty({ type: RoiDto })
  roi: RoiDto;

  @ApiProperty({
    ...point3,
    nullable: true,
    description:
      'Location of the minimum clearance (mm, prep mesh frame) of the scan the request is about',
  })
  minPoint: Point3 | null;

  @ApiProperty({ type: Number, nullable: true })
  minClearanceMm: number | null;

  @ApiProperty({ type: Number })
  thresholdMm: number;

  @ApiProperty({ type: String, enum: ['awaiting', 'decided'] })
  state: 'awaiting' | 'decided';

  @ApiProperty({
    type: DentistDecisionDto,
    nullable: true,
    description: 'The recorded choice; null until one is made',
  })
  decision: DentistDecisionDto | null;
}

/**
 * The dentist chose a rescan and the new scan has since passed the lab's
 * check: only who asked and what was recorded; no message and no scan data.
 */
export class DentistResolvedViewDto extends DentistViewBaseDto {
  @ApiProperty({ type: String, enum: ['resolved'] })
  state: 'resolved';

  @ApiProperty({ type: DentistDecisionDto })
  decision: DentistDecisionDto;
}

/**
 * A rescan has come in since the dentist answered (its check is running,
 * waiting on the lab, or flagged) and has not passed: the lab will be in
 * touch. Shaped like the resolved view, with no message and no scan data.
 * The link keeps this state for the rest of its life, including after the
 * lab sends a new decision request about the rescan: that request has its
 * own link, and this one never shows the old message again.
 */
export class DentistRescanReceivedViewDto extends DentistViewBaseDto {
  @ApiProperty({ type: String, enum: ['rescan_received'] })
  state: 'rescan_received';

  @ApiProperty({ type: DentistDecisionDto })
  decision: DentistDecisionDto;
}

/** What a dentist link shows: one decision request, nothing else of the lab's. */
export type DentistViewDto =
  | DentistRequestViewDto
  | DentistResolvedViewDto
  | DentistRescanReceivedViewDto;

/** OpenAPI schema of {@link DentistViewDto}, discriminated by `state`. */
export const DENTIST_VIEW_SCHEMA = {
  description:
    'A rescan (after any recorded choice) that has come in and not passed the lab\'s check (running, in review or flagged) shows `rescan_received` on the old link, also after the lab sends a new decision request (which has its own link); the old message is never shown again.',
  oneOf: [
    { $ref: getSchemaPath(DentistRequestViewDto) },
    { $ref: getSchemaPath(DentistResolvedViewDto) },
    { $ref: getSchemaPath(DentistRescanReceivedViewDto) },
  ],
  discriminator: {
    propertyName: 'state',
    mapping: {
      awaiting: getSchemaPath(DentistRequestViewDto),
      decided: getSchemaPath(DentistRequestViewDto),
      resolved: getSchemaPath(DentistResolvedViewDto),
      rescan_received: getSchemaPath(DentistRescanReceivedViewDto),
    },
  },
};

export class DentistDecisionRequestDto {
  @ApiProperty({ enum: DecisionChoice, enumName: 'DecisionChoice' })
  choice: DecisionChoice;

  @ApiProperty({ enum: DecidedBy, enumName: 'DecidedBy' })
  decidedBy: DecidedBy;
}

export class DentistLinkErrorDto {
  @ApiProperty({ type: String })
  message: string;
}
