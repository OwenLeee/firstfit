import { createRequire } from 'node:module';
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

type DisplayNames = components['schemas']['MaterialDisplayNames'];

/**
 * How each material is named to a dentist, read from the engine's OpenAPI
 * document in the contracts package (the engine's vocabulary owns the names).
 */
function loadDisplayNames(): DisplayNames {
  const spec = createRequire(import.meta.url)(
    '@firstfit/contracts/openapi/engine.json',
  ) as {
    components: {
      schemas: {
        MaterialDisplayNames?: {
          properties?: Record<string, { const?: unknown }>;
        };
      };
    };
  };
  const props = spec.components.schemas.MaterialDisplayNames?.properties ?? {};
  const names: Partial<Record<EngineMaterial, string>> = {};
  for (const m of ENGINE_MATERIALS) {
    const name = props[m]?.const;
    if (typeof name !== 'string') {
      throw new Error(`the engine contract has no display name for ${m}`);
    }
    names[m] = name;
  }
  return names as DisplayNames;
}

const DISPLAY_NAMES = loadDisplayNames();

/** The material as a dentist reads it, e.g. "lithium disilicate (e.max)". */
export function displayMaterial(m: Material): string {
  return DISPLAY_NAMES[fromPrismaMaterial(m)];
}

/**
 * A material name the engine wrote (e.g. in an Rx issue) as a dentist reads
 * it; a name the vocabulary does not know is shown with spaces.
 */
export function displayEngineMaterialName(name: string): string {
  return (ENGINE_MATERIALS as string[]).includes(name)
    ? DISPLAY_NAMES[name as EngineMaterial]
    : name.replace(/_/g, ' ');
}
