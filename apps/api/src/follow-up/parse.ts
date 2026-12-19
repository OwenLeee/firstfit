import { BadRequestException } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { CaseStatus } from '../generated/prisma/enums.js';
import { NAME_MAX_LENGTH, NOTE_MAX_LENGTH } from '../text-limits.js';

/** What was agreed on the call: the dentist rescans, or the lab proceeds as is. */
export const FOLLOW_UP_OUTCOMES = ['RESCAN', 'PROCEED'] as const;
export type FollowUpOutcome = (typeof FOLLOW_UP_OUTCOMES)[number];

export class FollowUpRequestDto {
  @ApiProperty({
    enum: FOLLOW_UP_OUTCOMES,
    enumName: 'FollowUpOutcome',
    description:
      'RESCAN puts the case on hold for a rescan from the portal; PROCEED releases it to design and excludes the guarantee for the clearance finding, as a dentist\'s own Proceed does',
  })
  outcome: FollowUpOutcome;

  @ApiProperty({
    type: String,
    minLength: 1,
    maxLength: NOTE_MAX_LENGTH,
    description: 'What was agreed on the call; trimmed, then required',
  })
  note: string;

  @ApiProperty({
    type: String,
    minLength: 1,
    maxLength: NAME_MAX_LENGTH,
    description: 'Who recorded the outcome',
  })
  recordedBy: string;
}

export class FollowUpResultDto {
  @ApiProperty({ enum: CaseStatus, enumName: 'CaseStatus' })
  status: CaseStatus;
}

/** A trimmed string of 1 to `max` characters, else 400 naming the field. */
export function requiredText(value: unknown, field: string, max: number) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '' || text.length > max) {
    throw new BadRequestException(`${field} must be 1 to ${max} characters`);
  }
  return text;
}

/** The follow-up body, checked by hand (the API has no global validation pipe). */
export function parseFollowUp(raw: unknown): FollowUpRequestDto {
  const b = (raw ?? {}) as Partial<Record<keyof FollowUpRequestDto, unknown>>;
  if (!FOLLOW_UP_OUTCOMES.includes(b.outcome as FollowUpOutcome)) {
    throw new BadRequestException('outcome must be RESCAN or PROCEED');
  }
  return {
    outcome: b.outcome as FollowUpOutcome,
    note: requiredText(b.note, 'note', NOTE_MAX_LENGTH),
    recordedBy: requiredText(b.recordedBy, 'recordedBy', NAME_MAX_LENGTH),
  };
}
