import { ApiProperty, type ApiPropertyOptions } from '@nestjs/swagger';
import type { QcFinding } from '../generated/prisma/client.js';
import { QcFindingType, Severity } from '../generated/prisma/enums.js';
import { findingText } from '../rx/issue-text.js';

// The parts of the case detail that the remake evidence shows too. Kept apart
// from dto.ts so that the remake DTOs can use them without an import cycle.

export type Point3 = [number, number, number];

export const point3: ApiPropertyOptions = {
  type: [Number],
  minItems: 3,
  maxItems: 3,
  description: 'x, y, z in millimetres, in the prep mesh frame',
};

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

export class ChainStatusDto {
  @ApiProperty({ type: Boolean })
  valid: boolean;

  @ApiProperty({ type: 'integer', nullable: true })
  brokenAtSeq: number | null;
}

function pointOf(location: unknown): Point3 | null {
  return (location as { point?: Point3 } | null)?.point ?? null;
}

/** A stored QC finding as the lab API shows it. */
export function toQcFindingDto(f: QcFinding): QcFindingDto {
  const detail = (f.detail as QcFindingDto['detail']) ?? null;
  return {
    id: f.id,
    type: f.type,
    measuredMm: f.measuredMm,
    thresholdMm: f.thresholdMm,
    severity: f.severity,
    point: pointOf(f.location),
    detail,
    text: findingText(f.type, detail),
  };
}
