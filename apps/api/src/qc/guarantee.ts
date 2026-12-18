import { FieldSource } from '../generated/prisma/enums.js';

/** A field of the Rx an issue can be about, named as the engine's merge names it. */
export type RxField = 'material' | 'fdi' | 'shade';

const FIELDS: readonly RxField[] = ['material', 'fdi', 'shade'];

/** The parts of a case's Rx extraction that decide whether it is settled. */
export type RxSettlement = {
  /** The merge's issues: conflicts, missing fields, low-confidence reads. */
  issues: readonly { field: string }[];
  /** Set when a technician confirmed the Rx. */
  confirmedBy: string | null;
};

/** What a technician has settled on a case. */
export type RxSettled = {
  materialSource: FieldSource | null;
  /** The Rx extraction's confirmedBy; null when unconfirmed or there is none. */
  confirmedBy: string | null;
};

/**
 * Whether a technician has settled this Rx issue. A confirm settles every
 * issue on the Rx at once (it must give a value for each field with one); a
 * technician-set material settles the issues about the material too.
 */
export function isSettledRxIssue(
  issue: { field: string },
  settled: RxSettled,
): boolean {
  return (
    settled.confirmedBy !== null ||
    (issue.field === 'material' &&
      settled.materialSource === FieldSource.TECHNICIAN)
  );
}

/**
 * Whether the case's Rx still has issues no technician has settled, on any
 * field: material, tooth or shade. A case with no extraction has none.
 */
export function hasOpenRxIssues(
  rx: RxSettlement | null,
  materialSource: FieldSource | null,
): boolean {
  return openRxFields(rx, materialSource).length > 0;
}

/** Each field the Rx still has an unsettled issue about, in a fixed order. */
export function openRxFields(
  rx: RxSettlement | null,
  materialSource: FieldSource | null,
): RxField[] {
  if (!rx) return [];
  const settled = { materialSource, confirmedBy: rx.confirmedBy };
  const open = new Set(
    rx.issues.filter((i) => !isSettledRxIssue(i, settled)).map((i) => i.field),
  );
  return FIELDS.filter((f) => open.has(f));
}
