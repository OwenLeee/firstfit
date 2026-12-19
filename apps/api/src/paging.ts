import { BadRequestException } from '@nestjs/common';

export const PAGE_SIZE_DEFAULT = 20;
export const PAGE_SIZE_MAX = 100;

/** A whole number written in plain digits, or undefined when absent. */
function wholeNumber(
  name: string,
  raw: unknown,
  min: number,
  max: number,
): number | undefined {
  if (raw === undefined) return undefined;
  const n = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    const range =
      max === Number.MAX_SAFE_INTEGER ? `at least ${min}` : `${min} to ${max}`;
    throw new BadRequestException(`${name} must be a whole number, ${range}`);
  }
  return n;
}

/**
 * `page` from 1 (default 1) and `pageSize` 1 to 100 (default 20) from a
 * query string. A value given more than once or in any other form is 400.
 */
export function parsePaging(query: unknown): {
  page: number;
  pageSize: number;
} {
  const q = (query ?? {}) as Record<string, unknown>;
  return {
    page: wholeNumber('page', q.page, 1, Number.MAX_SAFE_INTEGER) ?? 1,
    pageSize:
      wholeNumber('pageSize', q.pageSize, 1, PAGE_SIZE_MAX) ??
      PAGE_SIZE_DEFAULT,
  };
}
