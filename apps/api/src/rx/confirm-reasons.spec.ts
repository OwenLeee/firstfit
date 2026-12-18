import { CaseStatus, Material } from '../generated/prisma/enums.js';
import {
  ALREADY_CONFIRMED,
  missingFields,
  noFieldGiven,
  NOTHING_TO_CONFIRM,
  notConfirmableIn,
  notOpen,
  scanBelowMinimum,
  scanMeetsMinimum,
  toothNotScanned,
} from './confirm-reasons.js';

describe('Rx confirm refusals', () => {
  it('name the material the way a dentist reads it', () => {
    expect(scanMeetsMinimum(Material.LITHIUM_DISILICATE)).toBe(
      "The scan meets the minimum for lithium disilicate (e.max), so this case can't stay flagged with that material. Check the material with the dentist.",
    );
    expect(scanBelowMinimum(Material.PFM)).toBe(
      "The scan doesn't meet the minimum for PFM, so this passed case can't take that material. Check the material with the dentist.",
    );
  });

  it('speak of the prescription, not only its material', () => {
    expect(ALREADY_CONFIRMED).toBe('The prescription is already confirmed.');
    expect(NOTHING_TO_CONFIRM).toBe(
      "The prescription has no open questions, so there's nothing to confirm.",
    );
  });

  it.each([
    [CaseStatus.QC_RUNNING, 'QC running'],
    [CaseStatus.QC_FLAGGED, 'QC flagged'],
    [CaseStatus.READY_FOR_DESIGN, 'ready for design'],
    [CaseStatus.FOLLOW_UP, 'follow up'],
  ])('name the status %s in words', (status, words) => {
    expect(notConfirmableIn(status)).toBe(
      `This case is ${words}, so its prescription can't be confirmed now.`,
    );
  });

  it('name each open field a confirm left out', () => {
    expect(missingFields(['shade'])).toBe(
      'The confirm must give the shade: the prescription has an open question about it.',
    );
    expect(missingFields(['material', 'fdi', 'shade'])).toBe(
      'The confirm must give the material, the tooth and the shade: the prescription has an open question about each.',
    );
  });

  it('name the open fields when a confirm gave none of them', () => {
    expect(noFieldGiven(['shade'])).toBe(
      'The confirm must give the shade: the prescription has an open question about it.',
    );
    expect(noFieldGiven(['fdi', 'shade'])).toBe(
      'The confirm must give at least one of the tooth and the shade: the prescription has an open question about each.',
    );
  });

  it('name a field a confirm gave without an open question', () => {
    expect(notOpen('fdi')).toBe(
      "The prescription has no open question about the tooth, so the confirm can't give one.",
    );
  });

  it('name the scanned tooth when the confirmed tooth is another', () => {
    expect(toothNotScanned(36, 46)).toBe(
      "The scan is of tooth 36, so the prescription can't be confirmed for tooth 46. Check the tooth with the dentist.",
    );
  });
});
