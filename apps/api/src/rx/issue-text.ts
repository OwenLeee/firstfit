import type { components } from '@firstfit/contracts/engine';
import { isSettledRxIssue, type RxSettled } from '../qc/guarantee.js';
import type { Material, QcFindingType } from '../generated/prisma/enums.js';
import type { ConfirmedFields } from '../qc/guarantee.js';
import { displayEngineMaterialName, materialLabel } from './material.js';
import { RX_UNAVAILABLE_DETAIL, RX_UNREADABLE_DETAIL } from './stand-in.js';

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
/** The engine's detail when it could not finish reading the notes. */
const EXTRACTION_FAILED = /^extraction failed\b/;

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
  if (EXTRACTION_FAILED.test(detail) || detail === RX_UNREADABLE_DETAIL) {
    return 'The prescription notes could not be read automatically.';
  }
  if (detail === RX_UNAVAILABLE_DETAIL) {
    return 'The prescription notes have not been read yet; the reading service was unavailable.';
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

/** Who a settled issue reads as confirmed by: the source, as the Rx card's chip names it. */
const CONFIRMED_BY = 'Technician';

/**
 * The confirmed value of a settled issue's field as its line shows it, e.g.
 * "Zirconia" or "tooth 36".
 */
function confirmedValue(
  field: Field,
  c: ConfirmedFields,
  caseMaterial: Material | null,
): string | null {
  if (field === 'material') {
    const m = c.material ?? caseMaterial;
    return m ? materialLabel(m) : null;
  }
  if (field === 'fdi') {
    return c.toothFdi === undefined ? null : `tooth ${c.toothFdi}`;
  }
  return c.shade === undefined ? null : `shade ${c.shade}`;
}

/**
 * The Rx issues as the lab reads them: each open one in plain words, each one
 * a technician settled (see isSettledRxIssue) as what they confirmed, e.g.
 * "Confirmed: tooth 36 · Technician". `caseMaterial` names a material a
 * technician set.
 */
export function issuesForLab(
  issues: readonly RxIssue[],
  settled: RxSettled,
  caseMaterial: Material | null,
): (RxIssue & { text: string; settled: boolean })[] {
  return issues.map((issue) => {
    if (!isSettledRxIssue(issue, settled)) {
      return { ...issue, text: issueText(issue), settled: false };
    }
    const value = confirmedValue(issue.field, settled.confirmed, caseMaterial);
    return {
      ...issue,
      text: value
        ? `Confirmed: ${value} · ${CONFIRMED_BY}`
        : `Confirmed · ${CONFIRMED_BY}`,
      settled: true,
    };
  });
}

/** The Rx issue type each Rx finding type was stored from. */
const ISSUE_OF: Record<QcFindingType, RxIssue['type'] | null> = {
  CLEARANCE: null,
  RX_MISSING: 'rx_missing',
  RX_CONFLICT: 'rx_conflict',
  RX_LOW_CONFIDENCE: 'rx_low_confidence',
};

/**
 * An Rx finding in the plain words of the issue it was stored from (its
 * detail keeps the engine's wording as `message`); null for a clearance
 * finding or one without that detail.
 */
export function findingText(
  type: QcFindingType,
  detail: { field: string; message: string } | null,
): string | null {
  const issueType = ISSUE_OF[type];
  if (!issueType || !detail || !(detail.field in FIELD_NAMES)) return null;
  return issueText({
    type: issueType,
    field: detail.field as Field,
    detail: detail.message,
  });
}
