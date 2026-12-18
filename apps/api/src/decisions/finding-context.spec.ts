import { describe, expect, it } from 'vitest';
import {
  Material,
  QcFindingType,
  Severity,
} from '../generated/prisma/enums.js';
import { findingContext } from './decision-router.service.js';

const CASE = {
  toothFdi: 36,
  material: null,
  rxExtraction: {
    response: {
      merge: { candidate_materials: ['lithium_disilicate', 'zirconia'] },
    },
  },
};

function finding(
  type: QcFindingType,
  detail: { field: string; message: string } | null,
) {
  return {
    id: 'f1',
    type,
    severity: Severity.MEDIUM,
    measuredMm: null,
    thresholdMm: null,
    detail,
  };
}

describe('findingContext detail', () => {
  it('gives the drafter the plain issue text, not the engine detail', () => {
    const ctx = findingContext(
      finding(QcFindingType.RX_CONFLICT, {
        field: 'material',
        message:
          "structured material 'lithium_disilicate' differs from notes 'zirconia'",
      }),
      CASE,
    );
    expect(ctx.detail).toBe(
      'The form says lithium disilicate (e.max) but the notes say zirconia.',
    );
    expect(ctx.detail).not.toMatch(/structured/);
    expect(ctx.candidate_materials).toEqual(['lithium_disilicate', 'zirconia']);
  });

  it('gives plain text for a missing field', () => {
    const ctx = findingContext(
      finding(QcFindingType.RX_MISSING, {
        field: 'shade',
        message: 'shade not found',
      }),
      CASE,
    );
    expect(ctx.detail).toBe('No shade was found on the form or in the notes.');
  });

  it('keeps a clearance finding without detail text', () => {
    const ctx = findingContext(finding(QcFindingType.CLEARANCE, null), {
      ...CASE,
      material: Material.ZIRCONIA,
    });
    expect(ctx.detail).toBeNull();
  });
});
