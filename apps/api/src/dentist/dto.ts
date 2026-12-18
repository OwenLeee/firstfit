import { ApiProperty } from '@nestjs/swagger';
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

/** What a dentist link shows: one decision request, nothing else of the lab's. */
export class DentistViewDto {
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

  @ApiProperty({
    enum: ['awaiting', 'decided', 'resolved'],
    enumName: 'DentistViewState',
    description:
      'resolved: the dentist chose a rescan and the new scan has since passed the check; no scan data is returned',
  })
  state: 'awaiting' | 'decided' | 'resolved';

  @ApiProperty({
    type: DentistDecisionDto,
    nullable: true,
    description: 'The recorded choice; null until one is made',
  })
  decision: DentistDecisionDto | null;

  @ApiProperty({ type: String, format: 'date-time' })
  expiresAt: string;
}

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
