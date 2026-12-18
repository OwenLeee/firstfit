import type { components } from '@firstfit/contracts/engine';
import { Material } from '../generated/prisma/enums.js';

/** The engine's lowercase material names. */
export type EngineMaterial = NonNullable<
  components['schemas']['MergeResult']['resolved_material']
>;

const TO_PRISMA: Record<EngineMaterial, Material> = {
  zirconia: Material.ZIRCONIA,
  lithium_disilicate: Material.LITHIUM_DISILICATE,
  pfm: Material.PFM,
  full_metal: Material.FULL_METAL,
  other: Material.OTHER,
};

const FROM_PRISMA = Object.fromEntries(
  Object.entries(TO_PRISMA).map(([engine, prisma]) => [prisma, engine]),
) as Record<Material, EngineMaterial>;

export const ENGINE_MATERIALS = Object.keys(TO_PRISMA) as EngineMaterial[];

/** The only place the engine's material names meet the database enum. */
export function toPrismaMaterial(m: EngineMaterial): Material {
  return TO_PRISMA[m];
}

export function fromPrismaMaterial(m: Material): EngineMaterial {
  return FROM_PRISMA[m];
}
