import { CaseStatus, Material } from '../generated/prisma/enums.js';
import {
  ALREADY_CONFIRMED,
  notConfirmableIn,
  scanBelowMinimum,
  scanMeetsMinimum,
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

  it('say the material is already confirmed', () => {
    expect(ALREADY_CONFIRMED).toBe('The material is already confirmed.');
  });

  it.each([
    [CaseStatus.QC_RUNNING, 'QC running'],
    [CaseStatus.QC_FLAGGED, 'QC flagged'],
    [CaseStatus.READY_FOR_DESIGN, 'ready for design'],
    [CaseStatus.FOLLOW_UP, 'follow up'],
  ])('name the status %s in words', (status, words) => {
    expect(notConfirmableIn(status)).toBe(
      `This case is ${words}, so its material can't be confirmed now.`,
    );
  });
});
