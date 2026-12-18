import { FieldSource } from '../generated/prisma/enums.js';
import { hasOpenRxIssues } from './guarantee.js';

const conflict = { type: 'rx_conflict', field: 'material' } as const;
const noShade = { type: 'rx_missing', field: 'shade' } as const;
const lowFdi = { type: 'rx_low_confidence', field: 'fdi' } as const;

describe('hasOpenRxIssues', () => {
  it('is false without an extraction', () => {
    expect(hasOpenRxIssues(null, null)).toBe(false);
  });

  it('is false when the extraction raised no issues', () => {
    expect(hasOpenRxIssues({ issues: [], confirmedBy: null }, null)).toBe(
      false,
    );
  });

  it.each([conflict, noShade, lowFdi])(
    'is true for an unconfirmed %o',
    (issue) => {
      expect(
        hasOpenRxIssues({ issues: [issue], confirmedBy: null }, null),
      ).toBe(true);
    },
  );

  it('is false once a technician confirmed the Rx', () => {
    expect(
      hasOpenRxIssues(
        { issues: [conflict, noShade, lowFdi], confirmedBy: 'J. Park' },
        FieldSource.TECHNICIAN,
      ),
    ).toBe(false);
  });

  it('counts material issues as settled by a technician-set material', () => {
    expect(
      hasOpenRxIssues(
        { issues: [conflict], confirmedBy: null },
        FieldSource.TECHNICIAN,
      ),
    ).toBe(false);
    expect(
      hasOpenRxIssues(
        { issues: [conflict, noShade], confirmedBy: null },
        FieldSource.TECHNICIAN,
      ),
    ).toBe(true);
  });

  it('does not count a material read from the Rx as settled', () => {
    expect(
      hasOpenRxIssues(
        { issues: [conflict], confirmedBy: null },
        FieldSource.LLM,
      ),
    ).toBe(true);
  });
});
