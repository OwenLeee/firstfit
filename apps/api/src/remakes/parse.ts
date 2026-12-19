import { BadRequestException } from '@nestjs/common';
import { isCalendarDate } from '../dates.js';
import { requiredText } from '../follow-up/parse.js';
import { NAME_MAX_LENGTH, NOTE_MAX_LENGTH } from '../text-limits.js';
import { RemakeOutcome, RemakeReason } from '../generated/prisma/enums.js';
import type {
  LogRemakeRequestDto,
  RemakeDecisionRequestDto,
  ShipRequestDto,
} from './dto.js';

const REASONS = new Set<unknown>(Object.values(RemakeReason));
const OUTCOMES = new Set<unknown>(Object.values(RemakeOutcome));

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

/**
 * The lab decision body. A charge rate is a whole percent from 1 to 100,
 * given with CHARGED_PER_POLICY and with nothing else. Whether a note is
 * required depends on the suggestion, so the service checks that.
 */
export function parseRemakeDecision(
  raw: unknown,
): RemakeDecisionRequestDto & { note: string } {
  const b = (raw ?? {}) as Body<RemakeDecisionRequestDto>;
  if (!OUTCOMES.has(b.outcome)) {
    throw new BadRequestException(
      `outcome must be one of ${[...OUTCOMES].join(', ')}`,
    );
  }
  const outcome = b.outcome as RemakeOutcome;
  const rate = b.chargeRatePct;
  let chargeRatePct: number | null = null;
  if (outcome === RemakeOutcome.CHARGED_PER_POLICY) {
    if (
      typeof rate !== 'number' ||
      !Number.isInteger(rate) ||
      rate < 1 ||
      rate > 100
    ) {
      throw new BadRequestException(
        'chargeRatePct must be a whole percent from 1 to 100 when the outcome is CHARGED_PER_POLICY',
      );
    }
    chargeRatePct = rate;
  } else if (rate !== undefined && rate !== null) {
    throw new BadRequestException(
      'chargeRatePct is given only when the outcome is CHARGED_PER_POLICY',
    );
  }
  return {
    outcome,
    chargeRatePct,
    note: optionalNote(b.note),
    decidedBy: requiredText(b.decidedBy, 'decidedBy', NAME_MAX_LENGTH),
  };
}
