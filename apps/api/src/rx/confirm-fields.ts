import { constIntegers } from '../engine-consts.js';
import {
  CaseStatus,
  type FieldSource,
  type Material,
} from '../generated/prisma/enums.js';
import type { RxExtractResponse } from '../qc/engine.client.js';
import { openRxFields, type RxField } from '../qc/guarantee.js';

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

/** The stored confirmed fields, or none for a confirm stored before they were. */
export function confirmedFieldsOf(stored: unknown): ConfirmedFields {
  return stored !== null && typeof stored === 'object'
    ? (stored as ConfirmedFields)
    : {};
}

/** The Rx fields with an issue no technician has settled. */
export function openFieldsOf(
  rx: { response: unknown; confirmedBy: string | null } | null,
  materialSource: FieldSource | null,
): RxField[] {
  if (!rx) return [];
  const { issues } = (rx.response as RxExtractResponse).merge;
  return openRxFields({ issues, confirmedBy: rx.confirmedBy }, materialSource);
}

/**
 * The fields a confirm must give: each one with an open issue, and in
 * RX_REVIEW the material, which QC needs to decide.
 */
export function fieldsToConfirm(
  status: CaseStatus,
  open: RxField[],
): RxField[] {
  return status === CaseStatus.RX_REVIEW && !open.includes('material')
    ? ['material', ...open]
    : open;
}
