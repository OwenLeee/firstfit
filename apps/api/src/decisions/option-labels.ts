import type { components } from '@firstfit/contracts/engine';
import { constStrings } from '../engine-consts.js';

type OptionLabels = components['schemas']['OptionLabels'];
export type OptionKey = keyof OptionLabels;

export const OPTION_KEYS: readonly OptionKey[] = [
  'rescan',
  'proceed',
  'call_me',
];

/**
 * The label a dentist sees on each option, read from the engine's OpenAPI
 * document in the contracts package (the engine owns the labels).
 */
function loadLabels(): OptionLabels {
  const props = constStrings('OptionLabels');
  for (const k of OPTION_KEYS) {
    if (!(k in props)) {
      throw new Error(`the engine contract has no label for option ${k}`);
    }
  }
  return props as OptionLabels;
}

const LABELS = loadLabels();

export function isOptionKey(k: unknown): k is OptionKey {
  return typeof k === 'string' && (OPTION_KEYS as string[]).includes(k);
}

export function optionLabel(key: OptionKey): string {
  return LABELS[key];
}

/** Every option's fixed label, keyed by option. */
export function optionLabels(): OptionLabels {
  return { ...LABELS };
}

type Option = { key: OptionKey; label: string; consequence: string };

/**
 * A message with each option's label set from its key, so a message stored
 * with other wording reads with the fixed labels.
 */
export function withOptionLabels<M extends { options: Option[] }>(
  message: M,
): M;
export function withOptionLabels<M extends { options: Option[] }>(
  message: M | null,
): M | null;
export function withOptionLabels<M extends { options: Option[] }>(
  message: M | null,
): M | null {
  if (!message || !Array.isArray(message.options)) return message;
  return {
    ...message,
    options: message.options.map((o) =>
      isOptionKey(o.key) ? { ...o, label: optionLabel(o.key) } : o,
    ),
  };
}
