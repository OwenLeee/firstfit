import type { components } from '@firstfit/contracts/engine';
import { REFERENCE_IDS } from '../reference/reference-data.js';

export type StructuredRx = components['schemas']['StructuredRx'];

export type ScenarioKey = 'fcz-auto' | 'rx-conflict';

export interface Scenario {
  label: string;
  doctorId: string;
  /** Object prefix holding prep.stl, opposing.stl and case.json. */
  meshPrefix: 'scenarios/flagged/';
  rxStructured: StructuredRx;
  rxNotes: string;
}

/** Meshes a dentist's rescan brings in: the same case, a thicker occlusal gap. */
export const RESCAN_MESH_PREFIX = 'scenarios/passed/';

export const SCENARIOS: Record<ScenarioKey, Scenario> = {
  'fcz-auto': {
    label: 'Crown #36, material only in the notes (FCZ)',
    doctorId: REFERENCE_IDS.doctorLee,
    meshPrefix: 'scenarios/flagged/',
    rxStructured: {
      fdi: 36,
      restoration_type: 'crown',
      material: null,
      shade: null,
    },
    rxNotes: '#36 FCZ, A2, keep occl light pls',
  },
  'rx-conflict': {
    label: 'Crown #36, form and notes disagree on the material',
    doctorId: REFERENCE_IDS.doctorNovak,
    meshPrefix: 'scenarios/flagged/',
    rxStructured: {
      fdi: 36,
      restoration_type: 'crown',
      material: 'e.max',
      shade: null,
    },
    rxNotes: '#36 zirc crown, shade A3',
  },
};

export function isScenarioKey(value: unknown): value is ScenarioKey {
  return typeof value === 'string' && Object.hasOwn(SCENARIOS, value);
}
