import { ApiProperty } from '@nestjs/swagger';
import { CaseSummaryDto } from '../cases/dto.js';
import { Material, QcFindingType } from '../generated/prisma/enums.js';

export const DOCTOR_PERIODS = ['90d', 'all'] as const;
export type DoctorPeriod = (typeof DOCTOR_PERIODS)[number];

/** A share with its counts; never NaN: `raw` is null when n is 0. */
export class RateDto {
  @ApiProperty({ type: 'integer', minimum: 0 })
  k: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  n: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'k ÷ n, from 0 to 1; null when n is 0',
  })
  raw: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'The rate pulled toward the lab-wide rate (beta-binomial shrinkage), from 0 to 1; null when n is 0 or the dentist has too few cases to compare',
  })
  adjusted: number | null;
}

export class DoctorRowDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id: string;

  @ApiProperty({ type: String })
  displayName: string;

  @ApiProperty({
    type: 'integer',
    minimum: 0,
    description: 'Cases in the period',
  })
  cases: number;

  @ApiProperty({
    type: Boolean,
    description: 'Fewer cases than the minimum: show counts only',
  })
  tooFew: boolean;

  @ApiProperty({
    type: RateDto,
    description:
      'First QC runs without a clearance finding ÷ completed first runs (Rx findings do not count)',
  })
  firstTimePass: RateDto;

  @ApiProperty({
    type: 'integer',
    minimum: 0,
    description: 'Remakes logged and not yet decided',
  })
  openRemakes: number;
}

export class FlagTypeCountDto {
  @ApiProperty({ enum: QcFindingType, enumName: 'QcFindingType' })
  type: QcFindingType;

  @ApiProperty({
    type: 'integer',
    minimum: 0,
    description: 'Completed first runs with at least one finding of this type',
  })
  count: number;
}

export class FlagMaterialCountDto {
  @ApiProperty({
    enum: Material,
    enumName: 'Material',
    nullable: true,
    description: 'Null for cases with no material recorded',
  })
  material: Material | null;

  @ApiProperty({
    type: 'integer',
    minimum: 0,
    description: 'Of these, clearance-flagged on the first run',
  })
  flagged: number;

  @ApiProperty({
    type: 'integer',
    minimum: 0,
    description: 'Cases of this material with a completed first run',
  })
  cases: number;
}

export class FlagMixDto {
  @ApiProperty({ type: [FlagTypeCountDto] })
  byType: FlagTypeCountDto[];

  @ApiProperty({ type: [FlagMaterialCountDto] })
  byMaterial: FlagMaterialCountDto[];
}

export class RemakeRatesDto {
  @ApiProperty({
    type: RateDto,
    description: 'Clearance-related remakes ÷ shipped cases',
  })
  clearance: RateDto;

  @ApiProperty({
    type: RateDto,
    description: 'Every other remake reason, fracture included ÷ shipped cases',
  })
  other: RateDto;
}

export class EstimateInputDto {
  @ApiProperty({ type: String })
  name: string;

  @ApiProperty({
    type: String,
    description: 'The value as shown, with its unit',
  })
  value: string;

  @ApiProperty({
    type: String,
    description:
      "Where the value comes from; 'assumed' for a default assumption",
  })
  source: string;
}

/** A $ figure that is an estimate, with its formula and inputs as data. */
export class EstimateDto {
  @ApiProperty({ type: String, enum: ['Estimate'] })
  label: 'Estimate';

  @ApiProperty({
    type: Number,
    minimum: 0,
    description: 'US dollars, to the cent',
  })
  usd: number;

  @ApiProperty({ type: String })
  formula: string;

  @ApiProperty({ type: [EstimateInputDto] })
  inputs: EstimateInputDto[];
}

export class RateSourceDto {
  @ApiProperty({ type: String, enum: ['lab', 'assumed'] })
  kind: 'lab' | 'assumed';

  @ApiProperty({
    type: 'integer',
    nullable: true,
    description:
      'Proceeded-after-flag cases remade for clearance; null when assumed',
  })
  remade: number | null;

  @ApiProperty({
    type: 'integer',
    nullable: true,
    description:
      'Shipped proceeded-after-flag cases in the lab history; null when assumed',
  })
  proceeded: number | null;
}

export class PreventedEstimateDto extends EstimateDto {
  @ApiProperty({ type: 'integer', minimum: 0 })
  rescans: number;

  @ApiProperty({
    type: Number,
    description: 'Remake rate after Proceed as is, 0 to 1',
  })
  rate: number;

  @ApiProperty({ type: RateSourceDto })
  rateSource: RateSourceDto;

  @ApiProperty({ type: Number, description: 'Average remake cost, US dollars' })
  costUsd: number;
}

export class GuaranteeCostEstimateDto extends EstimateDto {
  @ApiProperty({ type: 'integer', minimum: 0 })
  covered: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  goodwill: number;

  @ApiProperty({ type: Number, description: 'Average remake cost, US dollars' })
  costUsd: number;

  @ApiProperty({ type: [String], description: 'What the figure counts' })
  included: string[];

  @ApiProperty({ type: [String], description: 'What the figure leaves out' })
  excluded: string[];
}

export class NextStepDto {
  @ApiProperty({
    type: String,
    enum: ['prep_reference', 'callback_window', 'none'],
  })
  kind: 'prep_reference' | 'callback_window' | 'none';

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The reference title, for prep_reference',
  })
  title: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The reference link, for prep_reference',
  })
  url: string | null;

  @ApiProperty({
    type: String,
    enum: ['too_few', 'nothing_stands_out'],
    nullable: true,
    description: 'Why nothing is suggested, for none',
  })
  reason: 'too_few' | 'nothing_stands_out' | null;
}

export class LabRatesDto {
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Lab-wide, same period',
  })
  firstTimePass: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Lab-wide, same period',
  })
  clearanceFlag: number | null;
}

export class DoctorDetailDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id: string;

  @ApiProperty({ type: String })
  displayName: string;

  @ApiProperty({ type: String, enum: DOCTOR_PERIODS })
  period: DoctorPeriod;

  @ApiProperty({ type: 'integer', description: 'Cases needed to compare' })
  minCases: number;

  @ApiProperty({ type: LabRatesDto })
  labRates: LabRatesDto;

  @ApiProperty({
    type: 'integer',
    minimum: 0,
    description: 'Cases in the period',
  })
  cases: number;

  @ApiProperty({
    type: 'integer',
    minimum: 0,
    description:
      'Of the cases in the period, how many are live (sent in through the scanner portal); the rest are generated history. Every dentist is synthetic',
  })
  liveCases: number;

  @ApiProperty({ type: Boolean })
  tooFew: boolean;

  @ApiProperty({ type: RateDto })
  firstTimePass: RateDto;

  @ApiProperty({
    type: RateDto,
    description: 'Clearance-flagged first runs ÷ completed first runs',
  })
  clearanceFlag: RateDto;

  @ApiProperty({ type: FlagMixDto })
  flagMix: FlagMixDto;

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Median minutes from sending a decision request to the answer',
  })
  responseMedianMin: number | null;

  @ApiProperty({
    type: 'integer',
    minimum: 0,
    description: 'Answered requests',
  })
  responses: number;

  @ApiProperty({
    type: RateDto,
    description: 'Rescanned ÷ clearance-flagged cases',
  })
  rescan: RateDto;

  @ApiProperty({ type: RemakeRatesDto })
  remake: RemakeRatesDto;

  @ApiProperty({ type: 'integer', minimum: 0 })
  openRemakes: number;

  @ApiProperty({ type: PreventedEstimateDto })
  prevented: PreventedEstimateDto;

  @ApiProperty({ type: GuaranteeCostEstimateDto })
  guaranteeCost: GuaranteeCostEstimateDto;

  @ApiProperty({
    type: NextStepDto,
    description: 'A rule-based suggestion; the lab decides',
  })
  nextStep: NextStepDto;

  @ApiProperty({
    type: [CaseSummaryDto],
    description: "The dentist's 10 newest cases in the period, by scan time",
  })
  recentCases: CaseSummaryDto[];
}
