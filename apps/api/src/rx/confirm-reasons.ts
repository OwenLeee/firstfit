import type { CaseStatus, Material } from '../generated/prisma/enums.js';
import type { RxField } from '../qc/guarantee.js';
import { displayMaterial } from './material.js';

/*
 * Why a technician's Rx confirm was refused (HTTP 409, or 400 for the fields
 * it gave), in words the lab page shows as they are.
 */

export const ALREADY_CONFIRMED = 'The prescription is already confirmed.';

export const NOTHING_TO_CONFIRM =
  "The prescription has no open questions, so there's nothing to confirm.";

export const NOT_MEASURED =
  "This case's scan hasn't been measured yet, so its prescription can't be confirmed now.";

const FIELD_WORDS: Record<RxField, string> = {
  material: 'the material',
  fdi: 'the tooth',
  shade: 'the shade',
};

/** "a", "a and b", "a, b and c". */
function list(words: string[]): string {
  return words.length < 2
    ? words.join('')
    : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

/** A confirm that left out a field the Rx has an open question about (400). */
export function missingFields(fields: RxField[]): string {
  const about = fields.length === 1 ? 'it' : 'each';
  return `The confirm must give ${list(fields.map((f) => FIELD_WORDS[f]))}: the prescription has an open question about ${about}.`;
}

/** A confirm that gave none of the fields the Rx has an open question about (400). */
export function noFieldGiven(open: RxField[]): string {
  if (open.length === 1) return missingFields(open);
  return `The confirm must give at least one of ${list(open.map((f) => FIELD_WORDS[f]))}: the prescription has an open question about each.`;
}

/** A confirm that gave a field the Rx has no open question about (400). */
export function notOpen(field: RxField): string {
  return `The prescription has no open question about ${FIELD_WORDS[field]}, so the confirm can't give one.`;
}

/** A confirmed tooth that is not the tooth the scan was measured on (400). */
export function toothNotScanned(caseTooth: number, tooth: number): string {
  return `The scan is of tooth ${caseTooth}, so the prescription can't be confirmed for tooth ${tooth}. Check the tooth with the dentist.`;
}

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
  return `This case is ${statusWords(status)}, so its prescription can't be confirmed now.`;
}
