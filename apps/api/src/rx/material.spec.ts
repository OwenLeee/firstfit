import { Material } from '../generated/prisma/enums.js';
import {
  displayMaterial,
  ENGINE_MATERIALS,
  fromPrismaMaterial,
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
