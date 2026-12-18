import { FieldSource } from '../generated/prisma/enums.js';
import {
  hasOpenRxIssues,
  isSettledRxIssue,
  openRxFields,
} from './guarantee.js';

const conflict = { type: 'rx_conflict', field: 'material' } as const;
const lowMaterial = { type: 'rx_low_confidence', field: 'material' } as const;
const noShade = { type: 'rx_missing', field: 'shade' } as const;
const lowShade = { type: 'rx_low_confidence', field: 'shade' } as const;
const lowFdi = { type: 'rx_low_confidence', field: 'fdi' } as const;
const toothMismatch = { type: 'rx_conflict', field: 'fdi' } as const;
const noTooth = { type: 'rx_missing', field: 'fdi' } as const;

describe('hasOpenRxIssues', () => {
  it('is false without an extraction', () => {
    expect(hasOpenRxIssues(null, null)).toBe(false);
  });

  it('is false when the extraction raised no issues', () => {
    expect(hasOpenRxIssues({ issues: [], confirmedBy: null }, null)).toBe(
      false,
    );
  });

  // Any open question on the Rx holds the guarantee, not only the material.
  it.each([
    ['a material conflict', conflict],
    ['a low-confidence material', lowMaterial],
    ['a missing shade', noShade],
    ['a low-confidence shade', lowShade],
    ['a low-confidence tooth', lowFdi],
    ['a tooth that differs from the case tooth', toothMismatch],
    ['a missing tooth', noTooth],
  ])('is true for an unconfirmed Rx with %s', (_, issue) => {
    expect(hasOpenRxIssues({ issues: [issue], confirmedBy: null }, null)).toBe(
      true,
    );
  });

  it('is false once a technician confirmed the Rx', () => {
    expect(
      hasOpenRxIssues(
        {
          issues: [conflict, noShade, lowFdi, toothMismatch, lowShade],
          confirmedBy: 'J. Park',
        },
        null,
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

describe('isSettledRxIssue', () => {
  const unconfirmed = (materialSource: FieldSource | null) => ({
    materialSource,
    confirmedBy: null,
  });

  it('settles a material issue once a technician set the material', () => {
    expect(
      isSettledRxIssue(conflict, unconfirmed(FieldSource.TECHNICIAN)),
    ).toBe(true);
  });

  it.each([FieldSource.LLM, FieldSource.STRUCTURED, null])(
    'leaves a material issue open for a material from %s',
    (source) => {
      expect(isSettledRxIssue(conflict, unconfirmed(source))).toBe(false);
    },
  );

  it('a technician-set material alone settles no issue on another field', () => {
    for (const issue of [noShade, lowShade, lowFdi, toothMismatch]) {
      expect(isSettledRxIssue(issue, unconfirmed(FieldSource.TECHNICIAN))).toBe(
        false,
      );
    }
  });

  it.each([conflict, noShade, lowShade, lowFdi, toothMismatch, noTooth])(
    'a confirmed Rx settles %o',
    (issue) => {
      expect(
        isSettledRxIssue(issue, {
          materialSource: null,
          confirmedBy: 'J. Park',
        }),
      ).toBe(true);
    },
  );
});

describe('openRxFields', () => {
  it('is empty without an extraction or once the Rx is confirmed', () => {
    expect(openRxFields(null, null)).toEqual([]);
    expect(
      openRxFields(
        { issues: [conflict, noShade], confirmedBy: 'J. Park' },
        null,
      ),
    ).toEqual([]);
  });

  it('names each field with an open issue once, material, tooth, shade', () => {
    expect(
      openRxFields(
        {
          issues: [lowShade, toothMismatch, conflict, noShade, lowFdi],
          confirmedBy: null,
        },
        null,
      ),
    ).toEqual(['material', 'fdi', 'shade']);
  });

  it('leaves out the material once a technician set it', () => {
    expect(
      openRxFields(
        { issues: [conflict, lowFdi], confirmedBy: null },
        FieldSource.TECHNICIAN,
      ),
    ).toEqual(['fdi']);
  });
});
