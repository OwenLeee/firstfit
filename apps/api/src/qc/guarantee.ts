import { FieldSource } from '../generated/prisma/enums.js';

/** The parts of a case's Rx extraction that decide whether it is settled. */
export type RxSettlement = {
  /** The merge's issues: conflicts, missing fields, low-confidence reads. */
  issues: readonly { field: string }[];
  /** Set when a technician confirmed the Rx. */
  confirmedBy: string | null;
};

/**
 * Whether a technician has settled this Rx issue: a technician-set material
 * settles the issues about the material, and only those.
 */
export function isSettledRxIssue(
  issue: { field: string },
  materialSource: FieldSource | null,
): boolean {
  return (
    issue.field === 'material' && materialSource === FieldSource.TECHNICIAN
  );
}

/**
 * Whether the case's Rx still has issues no technician has settled. A
 * confirmed Rx settles all of them; see isSettledRxIssue for the rest. A case
 * with no extraction has none.
 */
export function hasOpenRxIssues(
  rx: RxSettlement | null,
  materialSource: FieldSource | null,
): boolean {
  if (!rx || rx.confirmedBy !== null) return false;
  return rx.issues.some((i) => !isSettledRxIssue(i, materialSource));
}
