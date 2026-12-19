import { BadRequestException } from '@nestjs/common';
import { CaseStatus } from '../generated/prisma/enums.js';

export const PAGE_SIZE_DEFAULT = 20;
export const PAGE_SIZE_MAX = 100;

/** `all` lists every case; `review` only the cases that need review. */
export const CASE_LIST_VIEWS = ['all', 'review'] as const;
export type CaseListView = (typeof CASE_LIST_VIEWS)[number];

export interface CaseListQuery {
  page: number;
  pageSize: number;
  view: CaseListView;
  /** Only cases in this status; every status when absent. */
  status?: CaseStatus;
}

const STATUSES = new Set<string>(Object.values(CaseStatus));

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
 * The case list's query string: `page` from 1 (default 1), `pageSize` 1 to
 * 100 (default 20), `view` (default `all`) and an optional `status`. A value
 * given more than once or in any other form is refused.
 */
export function parseCaseListQuery(query: unknown): CaseListQuery {
  const q = (query ?? {}) as Record<string, unknown>;
  const page = wholeNumber('page', q.page, 1, Number.MAX_SAFE_INTEGER) ?? 1;
  const pageSize =
    wholeNumber('pageSize', q.pageSize, 1, PAGE_SIZE_MAX) ?? PAGE_SIZE_DEFAULT;
  let view: CaseListView = 'all';
  if (q.view !== undefined) {
    if (!CASE_LIST_VIEWS.includes(q.view as CaseListView)) {
      throw new BadRequestException(
        `view must be one of ${CASE_LIST_VIEWS.join(', ')}`,
      );
    }
    view = q.view as CaseListView;
  }
  if (q.status === undefined) return { page, pageSize, view };
  if (typeof q.status !== 'string' || !STATUSES.has(q.status)) {
    throw new BadRequestException(
      `status must be one of ${[...STATUSES].join(', ')}`,
    );
  }
  return { page, pageSize, view, status: q.status as CaseStatus };
}
