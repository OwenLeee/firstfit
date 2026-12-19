import { BadRequestException } from '@nestjs/common';

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/**
 * The calendar date of `d` in the server's time zone, as YYYY-MM-DD. Every
 * "today", every day a case shipped and every bound on a requested date goes
 * through this: a UTC date would put an evening behind UTC on the next day.
 */
export function localDate(d: Date): string {
  return `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * A database date column (`@db.Date`) as YYYY-MM-DD. Prisma reads such a
 * column as midnight UTC of that date, so the UTC fields are the date itself.
 */
export function storedDate(d: Date): string {
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** A YYYY-MM-DD date as the value to store in a `@db.Date` column. */
export function toStoredDate(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

/** Whether `s` is a real calendar date written YYYY-MM-DD. */
export function isCalendarDate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = toStoredDate(s);
  return !Number.isNaN(d.getTime()) && storedDate(d) === s;
}

/**
 * The day a remake was requested: `requestedOn`, or today when it is not
 * given. It may be neither after today nor before the day the case shipped,
 * both in the server's time zone; otherwise 400.
 */
export function checkRequestedOn(
  requestedOn: string | undefined,
  shippedAt: Date | null,
  now: Date,
): string {
  const today = localDate(now);
  const day = requestedOn ?? today;
  if (day > today) {
    throw new BadRequestException('requestedOn cannot be in the future');
  }
  if (shippedAt && day < localDate(shippedAt)) {
    throw new BadRequestException(
      'requestedOn cannot be before the case shipped',
    );
  }
  return day;
}
