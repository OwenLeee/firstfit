import { CaseStatus } from '../generated/prisma/enums.js';
import { canTransition, TRANSITIONS } from './case-state.js';

describe('case state machine', () => {
  it('allows RECEIVED -> QC_RUNNING', () => {
    expect(canTransition(CaseStatus.RECEIVED, CaseStatus.QC_RUNNING)).toBe(
      true,
    );
  });

  it('rejects RECEIVED -> SHIPPED', () => {
    expect(canTransition(CaseStatus.RECEIVED, CaseStatus.SHIPPED)).toBe(false);
  });

  it('has a TRANSITIONS entry for every CaseStatus', () => {
    for (const status of Object.values(CaseStatus)) {
      expect(TRANSITIONS).toHaveProperty(status);
    }
  });
});
