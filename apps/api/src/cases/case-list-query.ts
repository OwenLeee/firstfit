import { BadRequestException } from '@nestjs/common';
import { CaseStatus } from '../generated/prisma/enums.js';
import { parsePaging } from '../paging.js';
import { REVIEW_STATUSES } from './case-state.js';

export { PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX } from '../paging.js';

/**
 * `open`: every case not yet shipped, plus remakes waiting for a decision;
 * `review`: the cases waiting for the lab; `shipped`: shipped cases with no
 * remake; `all`: every case.
 */
export const CASE_LIST_VIEWS = ['open', 'review', 'shipped', 'all'] as const;
export type CaseListView = (typeof CASE_LIST_VIEWS)[number];

const CLOSED: readonly CaseStatus[] = [
  CaseStatus.SHIPPED,
  CaseStatus.REMAKE_IN_PROGRESS,
];

/**
 * Which statuses each view holds (null: every status) and how it is ordered:
 * newest created first, or for shipped cases newest shipped first; the id
 * breaks ties either way.
 */
export const CASE_VIEW_FILTER: Record<
  CaseListView,
  { statuses: readonly CaseStatus[] | null; order: 'created' | 'shipped' }
> = {
  open: {
    statuses: Object.values(CaseStatus).filter((s) => !CLOSED.includes(s)),
    order: 'created',
  },
  review: { statuses: REVIEW_STATUSES, order: 'created' },
  shipped: { statuses: [CaseStatus.SHIPPED], order: 'shipped' },
  all: { statuses: null, order: 'created' },
};

export interface CaseListQuery {
  page: number;
  pageSize: number;
  view: CaseListView;
  /** Only cases in this status; every status when absent. */
  status?: CaseStatus;
}

const STATUSES = new Set<string>(Object.values(CaseStatus));

/**
 * The case list's query string: `page` from 1 (default 1), `pageSize` 1 to
 * 100 (default 20), `view` (default `open`) and an optional `status`. A value
 * given more than once or in any other form is refused.
 */
export function parseCaseListQuery(query: unknown): CaseListQuery {
  const q = (query ?? {}) as Record<string, unknown>;
  const { page, pageSize } = parsePaging(q);
  let view: CaseListView = 'open';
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
