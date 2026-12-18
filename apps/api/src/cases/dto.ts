import { ApiProperty, type ApiPropertyOptions } from '@nestjs/swagger';
import {
  CaseStatus,
  QcFindingType,
  Severity,
} from '../generated/prisma/enums.js';

export type Point3 = [number, number, number];

const point3: ApiPropertyOptions = {
  type: [Number],
  minItems: 3,
  maxItems: 3,
  description: 'x, y, z in millimetres, in the prep mesh frame',
};

export class CaseSummaryDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id: string;

  @ApiProperty({ enum: CaseStatus, enumName: 'CaseStatus' })
  status: CaseStatus;

  @ApiProperty({ type: 'integer', description: 'FDI tooth number' })
  toothFdi: number;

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

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string;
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

  @ApiProperty({ type: 'object', additionalProperties: true })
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

export class CaseDetailDto extends CaseSummaryDto {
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

  @ApiProperty({ type: [CaseEventDto] })
  events: CaseEventDto[];

  @ApiProperty({ type: ChainStatusDto })
  chain: ChainStatusDto;
}
