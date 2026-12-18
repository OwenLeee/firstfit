import { constIntegers } from '../engine-consts.js';
import { CaseStatus, type FieldSource } from '../generated/prisma/enums.js';
import type { RxExtractResponse } from '../qc/engine.client.js';
import {
  type ConfirmedFields,
  openRxFields,
  type RxField,
} from '../qc/guarantee.js';

export { type ConfirmedFields, confirmedFieldsOf } from '../qc/guarantee.js';

/** The confirm request's key for each Rx field. */
export const CONFIRM_KEY: Record<RxField, keyof ConfirmedFields> = {
  material: 'material',
  fdi: 'toothFdi',
  shade: 'shade',
};

/** The longest shade a confirm takes, after trimming (e.g. "A2", "OM3", "BL2 incisal"). */
export const SHADE_MAX_LENGTH = 16;

/** Every FDI tooth number an Rx may name, from the engine's contract. */
export const FDI_TEETH: readonly number[] = constIntegers('FdiTeeth', 'teeth');

/** The Rx fields with an issue no technician has settled. */
export function openFieldsOf(
  rx: { response: unknown; confirmedFields: unknown } | null,
  materialSource: FieldSource | null,
): RxField[] {
  if (!rx) return [];
  const { issues } = (rx.response as RxExtractResponse).merge;
  return openRxFields(
    { issues, confirmedFields: rx.confirmedFields },
    materialSource,
  );
}

/**
 * The fields a confirm may give now: each one with an open issue, and in
 * RX_REVIEW the material, which QC needs to decide (there it is required).
 */
export function confirmableFields(
  status: CaseStatus,
  open: RxField[],
): RxField[] {
  return status === CaseStatus.RX_REVIEW && !open.includes('material')
    ? ['material', ...open]
    : open;
}
