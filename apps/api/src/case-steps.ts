import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { CaseStatus } from './generated/prisma/enums.js';

// Shared by the lab's recording endpoints (follow-up, ship, remake): how a
// request names its person, and how a step is refused when the case has
// moved on.

/** A trimmed string of 1 to `max` characters, else 400 naming the field. */
export function requiredText(value: unknown, field: string, max: number) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text === '' || text.length > max) {
    throw new BadRequestException(`${field} must be 1 to ${max} characters`);
  }
  return text;
}

/** A refusal because the case is not in a status that takes this step. */
export class WrongStatusDto {
  @ApiProperty({ type: String })
  message: string;

  @ApiProperty({
    enum: CaseStatus,
    enumName: 'CaseStatus',
    description: 'The status the case has now',
  })
  status: CaseStatus;
}

/** 409 whose body (WrongStatusDto) names the status the case has now. */
export class WrongStatus extends HttpException {
  constructor(message: string, status: CaseStatus) {
    super({ message, status }, HttpStatus.CONFLICT);
  }
}
