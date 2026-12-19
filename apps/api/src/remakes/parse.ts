import { BadRequestException } from '@nestjs/common';
import { isCalendarDate } from '../dates.js';
import { requiredText } from '../follow-up/parse.js';
import { RemakeReason } from '../generated/prisma/enums.js';
import { NAME_MAX_LENGTH, NOTE_MAX_LENGTH } from '../text-limits.js';
import type { LogRemakeRequestDto, ShipRequestDto } from './dto.js';

const REASONS = new Set<unknown>(Object.values(RemakeReason));

type Body<T> = Partial<Record<keyof T, unknown>>;

/** An optional note: trimmed, at most NOTE_MAX_LENGTH; empty when left out. */
export function optionalNote(value: unknown, field = 'note'): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.trim().length > NOTE_MAX_LENGTH) {
    throw new BadRequestException(
      `${field} must be text of at most ${NOTE_MAX_LENGTH} characters`,
    );
  }
  return value.trim();
}

/** The ship body, checked by hand (the API has no global validation pipe). */
export function parseShip(raw: unknown): ShipRequestDto {
  const b = (raw ?? {}) as Body<ShipRequestDto>;
  return { shippedBy: requiredText(b.shippedBy, 'shippedBy', NAME_MAX_LENGTH) };
}

/**
 * The log-remake body. The bounds on `requestedOn` need the case (its ship
 * date), so the service checks them under the case lock.
 */
export function parseLogRemake(
  raw: unknown,
): LogRemakeRequestDto & { note: string } {
  const b = (raw ?? {}) as Body<LogRemakeRequestDto>;
  if (!REASONS.has(b.reason)) {
    throw new BadRequestException(
      `reason must be one of ${[...REASONS].join(', ')}`,
    );
  }
  const requestedOn = b.requestedOn ?? undefined;
  if (requestedOn !== undefined && !isCalendarDate(requestedOn)) {
    throw new BadRequestException(
      'requestedOn must be a calendar date written YYYY-MM-DD',
    );
  }
  return {
    reason: b.reason as RemakeReason,
    requestedOn,
    note: optionalNote(b.note),
    loggedBy: requiredText(b.loggedBy, 'loggedBy', NAME_MAX_LENGTH),
  };
}
