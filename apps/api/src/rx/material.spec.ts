import { Material } from '../generated/prisma/enums.js';
import {
  displayMaterial,
  ENGINE_MATERIALS,
  fromPrismaMaterial,
  materialLabel,
  materialLabels,
  mentionTooltip,
  toPrismaMaterial,
} from './material.js';

describe('material names', () => {
  it.each([
    ['zirconia', Material.ZIRCONIA],
    ['lithium_disilicate', Material.LITHIUM_DISILICATE],
    ['pfm', Material.PFM],
    ['full_metal', Material.FULL_METAL],
    ['other', Material.OTHER],
  ] as const)('%s round-trips as %s', (engine, prisma) => {
    expect(toPrismaMaterial(engine)).toBe(prisma);
    expect(fromPrismaMaterial(prisma)).toBe(engine);
  });

  it('covers every Prisma material', () => {
    expect(ENGINE_MATERIALS.map(toPrismaMaterial).sort()).toEqual(
      Object.values(Material).sort(),
    );
  });
});

describe('displayMaterial', () => {
  it("uses the engine's names for a dentist", () => {
    expect(displayMaterial(Material.LITHIUM_DISILICATE)).toBe(
      'lithium disilicate (e.max)',
    );
    expect(displayMaterial(Material.ZIRCONIA)).toBe('zirconia');
  });

  it('has a name for every material', () => {
    for (const m of Object.values(Material)) {
      expect(displayMaterial(m)).toMatch(/\S/);
    }
  });
});

describe('materialLabel', () => {
  it('capitalises the engine name for a label on its own', () => {
    expect(materialLabels()).toEqual({
      ZIRCONIA: 'Zirconia',
      LITHIUM_DISILICATE: 'Lithium disilicate (e.max)',
      PFM: 'PFM',
      FULL_METAL: 'Full-metal',
      OTHER: 'Another material',
    });
    expect(materialLabel(Material.ZIRCONIA)).toBe('Zirconia');
  });

  it('starts no label with a lowercase letter', () => {
    for (const m of Object.values(Material)) {
      expect(materialLabel(m)).toMatch(/^[^a-z]/);
    }
  });
});

describe('mentionTooltip', () => {
  it.each([
    ['FCZ', 'zirconia', 'full-contour zirconia'],
    ['fcz', 'zirconia', 'full-contour zirconia'],
    ['Zr', 'zirconia', 'zirconia'],
    ['LDS', 'lithium_disilicate', 'lithium disilicate'],
    ['PFM', 'pfm', 'porcelain fused to metal'],
    ['FGC', 'full_metal', 'full gold crown'],
    ['fmc', 'full_metal', 'full metal crown'],
  ] as const)('expands the abbreviation %s', (text, material, tooltip) => {
    expect(mentionTooltip(text, material)).toBe(tooltip);
  });

  it.each([
    ['zirc', 'zirconia', 'zirconia'],
    ['BruxZir', 'zirconia', 'zirconia'],
    ['Katana', 'zirconia', 'zirconia'],
    ['e.max', 'lithium_disilicate', 'lithium disilicate (e.max)'],
    ['gold crown', 'full_metal', 'full-metal'],
  ] as const)('names the material for %s', (text, material, tooltip) => {
    expect(mentionTooltip(text, material)).toBe(tooltip);
  });
});
