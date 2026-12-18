import { Material, Severity } from '../generated/prisma/enums.js';

export type DecideInput = {
  minClearanceMm: number;
  /** null = the material is not resolved. */
  resolvedMaterial: Material | null;
  /** Used only when unresolved; empty means every material in `thresholds`. */
  candidateMaterials: Material[];
  thresholds: Partial<Record<Material, number>>;
  /** Used when the resolved material has no threshold of its own. */
  fallbackThresholdMm: number;
};

export type DecideOutcome =
  | {
      kind: 'passed' | 'flagged';
      thresholdMm: number;
      severity: Severity | null;
    }
  | { kind: 'rx_review'; thresholdMm: null; severity: null };

/** Clearance under this fraction of the threshold is rated HIGH. */
const HIGH_SEVERITY_FRACTION = 0.5;

/** Flags a clearance below `thresholdMm`; at or above it passes. */
export function clearanceOutcome(
  minClearanceMm: number,
  thresholdMm: number,
): Extract<DecideOutcome, { kind: 'passed' | 'flagged' }> {
  if (minClearanceMm >= thresholdMm) {
    return { kind: 'passed', thresholdMm, severity: null };
  }
  const severity =
    minClearanceMm < HIGH_SEVERITY_FRACTION * thresholdMm
      ? Severity.HIGH
      : Severity.MEDIUM;
  return { kind: 'flagged', thresholdMm, severity };
}

/**
 * Decides a QC run's outcome from its minimum clearance and the case material.
 *
 * With the material resolved, its threshold (or the fallback) decides. With it
 * unresolved, a clearance below the lowest candidate threshold fails whatever
 * the material turns out to be, so it is flagged against that threshold; a
 * clearance that clears it needs the material confirmed first (`rx_review`).
 */
export function decideOutcome(i: DecideInput): DecideOutcome {
  if (i.resolvedMaterial !== null) {
    return clearanceOutcome(
      i.minClearanceMm,
      i.thresholds[i.resolvedMaterial] ?? i.fallbackThresholdMm,
    );
  }
  const lowest =
    thresholdRange(i.candidateMaterials, i.thresholds)?.min ??
    i.fallbackThresholdMm;
  if (i.minClearanceMm < lowest)
    return clearanceOutcome(i.minClearanceMm, lowest);
  return { kind: 'rx_review', thresholdMm: null, severity: null };
}

/**
 * The thresholds an unresolved material could still take: the lowest and
 * highest of the candidates' (every material's in `thresholds` when there are
 * no candidates). Materials without a threshold are skipped; null when none
 * has one.
 */
export function thresholdRange(
  candidateMaterials: Material[],
  thresholds: Partial<Record<Material, number>>,
): { min: number; max: number } | null {
  const candidates =
    candidateMaterials.length > 0
      ? candidateMaterials
      : (Object.keys(thresholds) as Material[]);
  const known = candidates
    .map((m) => thresholds[m])
    .filter((t): t is number => t !== undefined);
  return known.length > 0
    ? { min: Math.min(...known), max: Math.max(...known) }
    : null;
}
