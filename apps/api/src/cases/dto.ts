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
      'Minimum clearance (mm) from the latest QC result; null before QC',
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

  @ApiProperty({ type: Number })
  measuredMm: number;

  @ApiProperty({ type: Number })
  thresholdMm: number;

  @ApiProperty({ enum: Severity, enumName: 'Severity' })
  severity: Severity;

  @ApiProperty(point3)
  point: Point3;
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
  @ApiProperty({ type: [QcFindingDto] })
  findings: QcFindingDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Presigned GET URL of the heatmap GLB; null before QC',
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
      'Location of the clearance finding (mm, prep mesh frame); null when there is no finding',
  })
  minPoint: Point3 | null;

  @ApiProperty({ type: [CaseEventDto] })
  events: CaseEventDto[];

  @ApiProperty({ type: ChainStatusDto })
  chain: ChainStatusDto;
}
