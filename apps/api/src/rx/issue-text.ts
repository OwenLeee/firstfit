import type { components } from '@firstfit/contracts/engine';
import { displayEngineMaterialName } from './material.js';

type RxIssue = components['schemas']['RxIssue'];
type Field = RxIssue['field'];

const FIELD_NAMES: Record<Field, string> = {
  material: 'material',
  shade: 'shade',
  fdi: 'tooth',
};

/** A Python repr of a string: '...' or "..." with backslash escapes. */
const REPR = String.raw`('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")`;
const CONFLICT = new RegExp(
  String.raw`^structured \w+ ${REPR} differs from notes ${REPR}$`,
);
const UNCERTAIN = new RegExp(
  String.raw`^\w+ ${REPR} read from notes with confidence [\d.]+$`,
);
const TOOTH_MISMATCH = /^Rx tooth (\S+) differs from case tooth (\S+)$/;
const UNRECOGNISED = /is not a recognised value$/;

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r' };

function unrepr(quoted: string): string {
  return quoted
    .slice(1, -1)
    .replace(/\\(.)/g, (_, ch: string) => ESCAPES[ch] ?? ch);
}

/** A value of the field as it reads in a sentence, e.g. "tooth 36". */
function value(field: Field, raw: string): string {
  if (field === 'material') return displayEngineMaterialName(raw);
  return `${FIELD_NAMES[field]} ${raw}`;
}

/**
 * An Rx issue in plain words for the lab, built from the type, field and the
 * values in the engine's detail (the only place stored issues keep them).
 * The detail itself is never shown.
 */
export function issueText(issue: RxIssue): string {
  const { type, field, detail } = issue;
  const name = FIELD_NAMES[field];
  if (type === 'rx_missing') {
    return `No ${field === 'fdi' ? 'tooth number' : name} was found on the form or in the notes.`;
  }
  if (type === 'rx_conflict') {
    const tooth = TOOTH_MISMATCH.exec(detail);
    if (tooth) {
      return `The prescription says tooth ${tooth[1]} but the case is for tooth ${tooth[2]}.`;
    }
    const m = CONFLICT.exec(detail);
    if (m) {
      return `The form says ${value(field, unrepr(m[1]))} but the notes say ${value(field, unrepr(m[2]))}.`;
    }
    return `The form and the notes disagree on the ${name}.`;
  }
  if (UNRECOGNISED.test(detail)) {
    return `The ${name} given is not one the lab recognises.`;
  }
  const m = UNCERTAIN.exec(detail);
  if (m) {
    return `The notes seem to say ${value(field, unrepr(m[1]))}, but not clearly enough to be sure.`;
  }
  return `The ${name} in the notes is unclear.`;
}
