import { Injectable } from '@nestjs/common';
import { CaseTransitionsService } from '../cases/case-transitions.service.js';
import { DEFAULT_THRESHOLD_MM } from '../config.js';
import type { Case, QcRun } from '../generated/prisma/client.js';
import {
  CaseStatus,
  GuaranteeStatus,
  type Material,
  QcFindingType,
} from '../generated/prisma/enums.js';
import type { TxClient } from '../prisma/prisma.service.js';
import {
  clearanceOutcome,
  decideOutcome,
  type DecideOutcome,
} from './decide.js';

export type DecideResult = 'waiting' | 'skipped' | DecideOutcome['kind'];

type ClearanceResult = Extract<DecideOutcome, { kind: 'passed' | 'flagged' }>;

const STATUS_OF: Record<DecideOutcome['kind'], CaseStatus> = {
  passed: CaseStatus.QC_PASSED,
  flagged: CaseStatus.QC_FLAGGED,
  rx_review: CaseStatus.RX_REVIEW,
};

/**
 * Records a passed or flagged QC outcome on the case: the threshold applied,
 * when QC finished, the clearance finding (flagged) or guarantee eligibility
 * (passed). Runs inside the transition that records the outcome.
 */
export async function applyQcOutcome(
  tx: TxClient,
  c: Pick<Case, 'id'>,
  run: Pick<QcRun, 'id' | 'minClearanceMm' | 'minPoint'>,
  outcome: ClearanceResult,
): Promise<void> {
  await tx.case.update({
    where: { id: c.id },
    data: {
      thresholdMm: outcome.thresholdMm,
      qcDoneAt: new Date(),
      // A run the sweeper marked as stuck may still finish; the result wins.
      qcError: null,
      ...(outcome.kind === 'passed' && {
        guaranteeStatus: GuaranteeStatus.ELIGIBLE,
      }),
    },
  });
  if (outcome.kind !== 'flagged' || outcome.severity === null) return;
  await tx.qcFinding.create({
    data: {
      caseId: c.id,
      qcRunId: run.id,
      type: QcFindingType.CLEARANCE,
      measuredMm: run.minClearanceMm,
      thresholdMm: outcome.thresholdMm,
      location: { point: run.minPoint },
      severity: outcome.severity,
    },
  });
}

async function clearQcError(tx: TxClient, caseId: string): Promise<void> {
  await tx.case.update({ where: { id: caseId }, data: { qcError: null } });
}

/** Turns a measured QC run into the case's QC result transition. */
@Injectable()
export class QcDecider {
  constructor(private readonly transitions: CaseTransitionsService) {}

  /**
   * Decides the latest QC run of a QC_RUNNING case, under the case lock, so
   * concurrent callers record exactly one result. `waiting` when the run has
   * no clearance yet, `skipped` when the case has already left QC_RUNNING.
   */
  async decide(caseId: string): Promise<DecideResult> {
    let result: DecideResult = 'skipped';
    await this.transitions.transitionWith(caseId, 'system', async (tx, c) => {
      if (c.status !== CaseStatus.QC_RUNNING) {
        result = 'skipped';
        return null;
      }
      const run = await tx.qcRun.findFirst({
        where: { caseId },
        orderBy: { attempt: 'desc' },
      });
      if (!run?.clearanceDoneAt || run.minClearanceMm === null) {
        result = 'waiting';
        return null;
      }
      const outcome = await this.outcomeFor(tx, c, run.minClearanceMm);
      result = outcome.kind;
      return {
        to: STATUS_OF[outcome.kind],
        payload: {
          qc_run_id: run.id,
          attempt: run.attempt,
          input_hash: run.inputHash,
          min_clearance_mm: run.minClearanceMm,
          min_point: run.minPoint,
          threshold_mm: outcome.thresholdMm,
          material: c.material,
          engine_elapsed_ms: run.engineElapsedMs,
          warnings: run.warnings,
        },
        apply:
          outcome.kind === 'rx_review'
            ? (t) => clearQcError(t, c.id)
            : (t) => applyQcOutcome(t, c, run, outcome),
      };
    });
    return result;
  }

  private async outcomeFor(
    tx: TxClient,
    c: Case,
    minClearanceMm: number,
  ): Promise<DecideOutcome> {
    // A case without a material is measured against the fallback threshold.
    if (c.material === null) {
      return clearanceOutcome(minClearanceMm, DEFAULT_THRESHOLD_MM);
    }
    const rows = await tx.labThreshold.findMany({ where: { labId: c.labId } });
    const thresholds: Partial<Record<Material, number>> = Object.fromEntries(
      rows.map((r) => [r.material, r.minOcclusalMm]),
    );
    return decideOutcome({
      minClearanceMm,
      resolvedMaterial: c.material,
      candidateMaterials: [],
      thresholds,
      fallbackThresholdMm: DEFAULT_THRESHOLD_MM,
    });
  }
}
