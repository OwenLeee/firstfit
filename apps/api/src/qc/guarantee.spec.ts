import { FieldSource, Material } from '../generated/prisma/enums.js';
import {
  confirmedFieldsOf,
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

const ALL = {
  material: Material.ZIRCONIA,
  toothFdi: 36,
  shade: 'A2',
};

describe('hasOpenRxIssues', () => {
  it('is false without an extraction', () => {
    expect(hasOpenRxIssues(null, null)).toBe(false);
  });

  it('is false when the extraction raised no issues', () => {
    expect(hasOpenRxIssues({ issues: [], confirmedFields: null }, null)).toBe(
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
    expect(
      hasOpenRxIssues({ issues: [issue], confirmedFields: null }, null),
    ).toBe(true);
  });

  it('is false once a confirm gave every field in question', () => {
    expect(
      hasOpenRxIssues(
        {
          issues: [conflict, noShade, lowFdi, toothMismatch, lowShade],
          confirmedFields: ALL,
        },
        FieldSource.TECHNICIAN,
      ),
    ).toBe(false);
  });

  it('counts material issues as settled by a technician-set material', () => {
    expect(
      hasOpenRxIssues(
        { issues: [conflict], confirmedFields: null },
        FieldSource.TECHNICIAN,
      ),
    ).toBe(false);
    expect(
      hasOpenRxIssues(
        { issues: [conflict, noShade], confirmedFields: null },
        FieldSource.TECHNICIAN,
      ),
    ).toBe(true);
  });

  it('does not count a material read from the Rx as settled', () => {
    expect(
      hasOpenRxIssues(
        { issues: [conflict], confirmedFields: null },
        FieldSource.LLM,
      ),
    ).toBe(true);
  });

  it('leaves a field the confirm did not give open', () => {
    expect(
      hasOpenRxIssues(
        { issues: [noShade, lowFdi], confirmedFields: { toothFdi: 36 } },
        null,
      ),
    ).toBe(true);
  });
});

describe('isSettledRxIssue', () => {
  const settled = (
    materialSource: FieldSource | null,
    confirmed: Parameters<typeof isSettledRxIssue>[1]['confirmed'] = {},
  ) => ({ materialSource, confirmed });

  it('settles a material issue once a technician set the material', () => {
    expect(isSettledRxIssue(conflict, settled(FieldSource.TECHNICIAN))).toBe(
      true,
    );
  });

  it.each([FieldSource.LLM, FieldSource.STRUCTURED, null])(
    'leaves a material issue open for a material from %s',
    (source) => {
      expect(isSettledRxIssue(conflict, settled(source))).toBe(false);
    },
  );

  it('a technician-set material alone settles no issue on another field', () => {
    for (const issue of [noShade, lowShade, lowFdi, toothMismatch]) {
      expect(isSettledRxIssue(issue, settled(FieldSource.TECHNICIAN))).toBe(
        false,
      );
    }
  });

  it.each([
    [lowFdi, { toothFdi: 36 }],
    [toothMismatch, { toothFdi: 36 }],
    [noTooth, { toothFdi: 36 }],
    [noShade, { shade: 'A2' }],
    [lowShade, { shade: 'A2' }],
    [conflict, { material: Material.PFM }],
  ] as const)('settles %o with the confirmed %o', (issue, confirmed) => {
    expect(isSettledRxIssue(issue, settled(null, confirmed))).toBe(true);
  });

  it('a confirmed tooth does not settle the shade, nor the other way round', () => {
    expect(isSettledRxIssue(noShade, settled(null, { toothFdi: 36 }))).toBe(
      false,
    );
    expect(isSettledRxIssue(lowFdi, settled(null, { shade: 'A2' }))).toBe(
      false,
    );
  });
});

describe('openRxFields', () => {
  it('is empty without an extraction or once every field is confirmed', () => {
    expect(openRxFields(null, null)).toEqual([]);
    expect(
      openRxFields({ issues: [conflict, noShade], confirmedFields: ALL }, null),
    ).toEqual([]);
  });

  it('names each field with an open issue once, material, tooth, shade', () => {
    expect(
      openRxFields(
        {
          issues: [lowShade, toothMismatch, conflict, noShade, lowFdi],
          confirmedFields: null,
        },
        null,
      ),
    ).toEqual(['material', 'fdi', 'shade']);
  });

  it('leaves out the material once a technician set it', () => {
    expect(
      openRxFields(
        { issues: [conflict, lowFdi], confirmedFields: null },
        FieldSource.TECHNICIAN,
      ),
    ).toEqual(['fdi']);
  });
});

describe('confirmedFieldsOf', () => {
  it('reads what a confirm stored', () => {
    expect(confirmedFieldsOf(ALL)).toEqual(ALL);
    expect(confirmedFieldsOf({ shade: 'A2' })).toEqual({ shade: 'A2' });
  });

  it.each([null, undefined, 'A2', 36, [], [ALL]])(
    'reads %o as nothing confirmed',
    (stored) => {
      expect(confirmedFieldsOf(stored)).toEqual({});
    },
  );

  it('drops keys it does not know and values of the wrong kind', () => {
    expect(
      confirmedFieldsOf({
        material: 'UNOBTAINIUM',
        toothFdi: '36',
        shade: '',
        other: 'x',
      }),
    ).toEqual({});
    expect(
      confirmedFieldsOf({ material: Material.PFM, toothFdi: 36.5, shade: 7 }),
    ).toEqual({ material: Material.PFM });
  });
});
