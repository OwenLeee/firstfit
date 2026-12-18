import { createRequire } from 'node:module';

/** A schema in the engine's OpenAPI document whose properties are consts. */
type ConstSchema = { properties?: Record<string, { const?: unknown }> };

/** The engine's OpenAPI document in the contracts package. */
const ENGINE_SPEC = createRequire(import.meta.url)(
  '@firstfit/contracts/openapi/engine.json',
) as { components: { schemas: Record<string, ConstSchema | undefined> } };

/**
 * Every property of a const schema in the engine's OpenAPI document with its
 * fixed string value (the engine owns these words; the API only reads them).
 */
export function constStrings(schema: string): Record<string, string> {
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
