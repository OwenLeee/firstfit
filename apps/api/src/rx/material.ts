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

/** A schema in the engine's OpenAPI document whose properties are consts. */
type ConstSchema = { properties?: Record<string, { const?: unknown }> };

/** The engine's OpenAPI document in the contracts package. */
const ENGINE_SPEC = createRequire(import.meta.url)(
  '@firstfit/contracts/openapi/engine.json',
) as { components: { schemas: Record<string, ConstSchema | undefined> } };

/** Every property of a const schema with its fixed string value. */
function constStrings(schema: string): Record<string, string> {
  const props = ENGINE_SPEC.components.schemas[schema]?.properties ?? {};
  const out: Record<string, string> = {};
  for (const [key, prop] of Object.entries(props)) {
    if (typeof prop.const !== 'string') {
      throw new Error(`the engine contract has no fixed ${schema}.${key}`);
    }
    out[key] = prop.const;
  }
  return out;
}

/**
 * How each material is named to a dentist, read from the engine's OpenAPI
 * document in the contracts package (the engine's vocabulary owns the names).
 */
function loadDisplayNames(): DisplayNames {
  const props = constStrings('MaterialDisplayNames');
  for (const m of ENGINE_MATERIALS) {
    if (!(m in props)) {
      throw new Error(`the engine contract has no display name for ${m}`);
    }
  }
  return props as DisplayNames;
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

/** What each material abbreviation stands for, keyed lowercase (engine vocabulary). */
const ABBREVIATIONS = new Map(
  Object.entries(constStrings('MaterialAbbreviations')),
);

/**
 * The tooltip for a material term in the notes: an abbreviation's expansion
 * (e.g. "FCZ" is "full-contour zirconia"), otherwise the material's name.
 */
export function mentionTooltip(text: string, material: EngineMaterial): string {
  return ABBREVIATIONS.get(text.toLowerCase()) ?? DISPLAY_NAMES[material];
}

/** Every material as a dentist reads it, keyed by the database enum. */
export function materialNames(): Record<Material, string> {
  return Object.fromEntries(
    Object.values(Material).map((m) => [m, displayMaterial(m)]),
  ) as Record<Material, string>;
}
