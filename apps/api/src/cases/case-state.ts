import { CaseStatus } from '../generated/prisma/enums.js';

const S = CaseStatus;

/** Allowed status transitions. Terminal states map to an empty list. */
export const TRANSITIONS: Record<CaseStatus, CaseStatus[]> = {
  [S.RECEIVED]: [S.QC_RUNNING],
  [S.QC_RUNNING]: [S.RX_REVIEW, S.QC_PASSED, S.QC_FLAGGED],
  [S.RX_REVIEW]: [S.QC_PASSED, S.QC_FLAGGED],
  [S.QC_PASSED]: [S.READY_FOR_DESIGN],
  [S.QC_FLAGGED]: [S.AWAITING_DECISION, S.PENDING_REVIEW],
  [S.PENDING_REVIEW]: [S.AWAITING_DECISION],
  [S.AWAITING_DECISION]: [S.ON_HOLD, S.READY_FOR_DESIGN, S.FOLLOW_UP],
  [S.FOLLOW_UP]: [S.ON_HOLD, S.READY_FOR_DESIGN],
  [S.ON_HOLD]: [S.QC_RUNNING],
  [S.READY_FOR_DESIGN]: [S.SHIPPED],
  [S.SHIPPED]: [S.REMAKE_REVIEW],
  [S.REMAKE_REVIEW]: [S.REMAKE_IN_PROGRESS],
  [S.REMAKE_IN_PROGRESS]: [],
};

/**
 * The statuses in which a case waits for the lab: a drafted message to
 * review, an Rx question to settle, a dentist who asked for a call or did
 * not answer, or a remake to decide. The case list's review view and its
 * count use this.
 */
export const REVIEW_STATUSES: readonly CaseStatus[] = [
  S.PENDING_REVIEW,
  S.RX_REVIEW,
  S.FOLLOW_UP,
  S.REMAKE_REVIEW,
];

export function canTransition(from: CaseStatus, to: CaseStatus): boolean {
  return TRANSITIONS[from].includes(to);
}
