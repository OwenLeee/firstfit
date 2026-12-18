import type { CaseStatus, Material } from '../generated/prisma/enums.js';
import { displayMaterial } from './material.js';

/*
 * Why a technician's material confirm was refused (HTTP 409), in words the
 * lab page shows as they are.
 */

export const ALREADY_CONFIRMED = 'The material is already confirmed.';

export const NOTHING_TO_CONFIRM =
  "The prescription has no open question about the material, so there's nothing to confirm.";

export const NOT_MEASURED =
  "This case's scan hasn't been measured yet, so its material can't be confirmed now.";

/** A flagged case the confirmed material would no longer flag. */
export function scanMeetsMinimum(material: Material): string {
  return `The scan meets the minimum for ${displayMaterial(material)}, so this case can't stay flagged with that material. Check the material with the dentist.`;
}

/** A passed case the confirmed material would not pass. */
export function scanBelowMinimum(material: Material): string {
  return `The scan doesn't meet the minimum for ${displayMaterial(material)}, so this passed case can't take that material. Check the material with the dentist.`;
}

/** "QC_FLAGGED" -> "QC flagged". */
function statusWords(status: CaseStatus): string {
  return status
    .toLowerCase()
    .replaceAll('_', ' ')
    .replace(/\bqc\b/, 'QC')
    .replace(/\brx\b/, 'Rx');
}

/** A case in a status where no confirm is taken. */
export function notConfirmableIn(status: CaseStatus): string {
  return `This case is ${statusWords(status)}, so its material can't be confirmed now.`;
}
