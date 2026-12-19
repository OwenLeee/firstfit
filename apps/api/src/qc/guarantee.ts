import {
  FieldSource,
  GuaranteeStatus,
  Material,
  QcFindingType,
} from '../generated/prisma/enums.js';
import type { TxClient } from '../prisma/prisma.service.js';

/** A field of the Rx an issue can be about, named as the engine's merge names it. */
export type RxField = 'material' | 'fdi' | 'shade';

const FIELDS: readonly RxField[] = ['material', 'fdi', 'shade'];

/**
 * What a technician's confirm gave for each Rx field it settled, keyed as the
 * confirm request names them. Stored on the Rx extraction and logged in the
 * `rx_confirmed` event.
 */
export type ConfirmedFields = {
  material?: Material;
  toothFdi?: number;
  shade?: string;
};

const MATERIALS = new Set<unknown>(Object.values(Material));

/**
 * The confirmed fields stored on an Rx extraction. Only known keys with a
 * value of the right kind count; anything else (null for a confirm stored
 * before the fields were kept, or malformed JSON) reads as nothing confirmed.
 */
export function confirmedFieldsOf(stored: unknown): ConfirmedFields {
  if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) {
    return {};
  }
  const s = stored as Record<string, unknown>;
  const out: ConfirmedFields = {};
  if (MATERIALS.has(s.material)) out.material = s.material as Material;
  if (Number.isInteger(s.toothFdi)) out.toothFdi = s.toothFdi as number;
  if (typeof s.shade === 'string' && s.shade !== '') out.shade = s.shade;
  return out;
}

/** The parts of a case's Rx extraction that decide whether it is settled. */
export type RxSettlement = {
  /** The merge's issues: conflicts, missing fields, low-confidence reads. */
  issues: readonly { field: string }[];
  /** The extraction's stored confirmedFields (see confirmedFieldsOf). */
  confirmedFields: unknown;
};

/** What a technician has settled on a case. */
export type RxSettled = {
  materialSource: FieldSource | null;
  /** What a confirm gave; empty when no confirm recorded any field. */
  confirmed: ConfirmedFields;
};

/**
 * Whether a technician has settled this Rx issue: a confirm gave its field,
 * or, for a material issue, a technician set the material. A confirm stored
 * before the fields were kept settled only the material it set.
 */
export function isSettledRxIssue(
  issue: { field: string },
  settled: RxSettled,
): boolean {
  const { confirmed } = settled;
  switch (issue.field) {
    case 'material':
      return (
        settled.materialSource === FieldSource.TECHNICIAN ||
        confirmed.material !== undefined
      );
    case 'fdi':
      return confirmed.toothFdi !== undefined;
    case 'shade':
      return confirmed.shade !== undefined;
    default:
      return false;
  }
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
  const settled = {
    materialSource,
    confirmed: confirmedFieldsOf(rx.confirmedFields),
  };
  const open = new Set(
    rx.issues.filter((i) => !isSettledRxIssue(i, settled)).map((i) => i.field),
  );
  return FIELDS.filter((f) => open.has(f));
}

/**
 * The guarantee change a Proceed as is makes, whether the dentist chose it
 * on the link or the lab recorded it after a call: the guarantee is EXCLUDED
 * for the clearance finding of the run the dentist was asked about (none
 * when that run has no clearance finding).
 */
export async function excludeGuaranteeForProceed(
  tx: TxClient,
  caseId: string,
  qcRunId: string,
): Promise<void> {
  const finding = await tx.qcFinding.findFirst({
    where: { qcRunId, type: QcFindingType.CLEARANCE },
    select: { id: true },
  });
  await tx.case.update({
    where: { id: caseId },
    data: {
      guaranteeStatus: GuaranteeStatus.EXCLUDED,
      guaranteeExcludedFindingId: finding?.id ?? null,
    },
  });
}
