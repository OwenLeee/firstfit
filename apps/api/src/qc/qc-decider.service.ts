import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { CaseTransitionsService } from '../cases/case-transitions.service.js';
import { DEFAULT_THRESHOLD_MM } from '../config.js';
import type { Case, QcRun } from '../generated/prisma/client.js';
import {
  CaseStatus,
  FieldSource,
  GuaranteeStatus,
  type Material,
  QcFindingType,
  Severity,
} from '../generated/prisma/enums.js';
import type { TxClient } from '../prisma/prisma.service.js';
import { toPrismaMaterial } from '../rx/material.js';
import { decideOutcome, type DecideOutcome } from './decide.js';
import { hasOpenRxIssues } from './guarantee.js';
import { DECISION_ROUTER, type DecisionRouter } from './decision-router.js';
import type { RxExtractResponse } from './engine.client.js';

export type DecideResult = 'waiting' | 'skipped' | DecideOutcome['kind'];

type ClearanceResult = Extract<DecideOutcome, { kind: 'passed' | 'flagged' }>;
type RxMerge = RxExtractResponse['merge'];
type RxIssue = RxMerge['issues'][number];

export type ConfirmResult = {
  status: CaseStatus;
  material: Material;
  thresholdMm: number;
};

const STATUS_OF: Record<DecideOutcome['kind'], CaseStatus> = {
  passed: CaseStatus.QC_PASSED,
  flagged: CaseStatus.QC_FLAGGED,
  rx_review: CaseStatus.RX_REVIEW,
};

const FINDING_OF: Record<RxIssue['type'], QcFindingType> = {
  rx_missing: QcFindingType.RX_MISSING,
  rx_conflict: QcFindingType.RX_CONFLICT,
  rx_low_confidence: QcFindingType.RX_LOW_CONFIDENCE,
};

/**
 * Records a passed or flagged QC outcome on the case: the threshold applied,
 * when QC finished, the clearance finding (flagged) or the guarantee (passed):
 * ELIGIBLE, or PENDING_RX while the Rx has issues no technician has settled.
 * Runs inside the transition that records the outcome.
 */
export async function applyQcOutcome(
  tx: TxClient,
  c: Pick<Case, 'id'>,
  run: Pick<QcRun, 'id' | 'minClearanceMm' | 'minPoint'>,
  outcome: ClearanceResult,
  rx: { openIssues: boolean },
): Promise<void> {
  await tx.case.update({
    where: { id: c.id },
    data: {
      thresholdMm: outcome.thresholdMm,
      qcDoneAt: new Date(),
      // A run the sweeper marked as stuck may still finish; the result wins.
      qcError: null,
      ...(outcome.kind === 'passed' && {
        guaranteeStatus: rx.openIssues
          ? GuaranteeStatus.PENDING_RX
          : GuaranteeStatus.ELIGIBLE,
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

/** One LOW finding per Rx issue, on the run being decided. */
async function createRxFindings(
  tx: TxClient,
  caseId: string,
  qcRunId: string,
  issues: RxIssue[],
): Promise<void> {
  if (issues.length === 0) return;
  await tx.qcFinding.createMany({
    data: issues.map((i) => ({
      caseId,
      qcRunId,
      type: FINDING_OF[i.type],
      severity: Severity.LOW,
      detail: { field: i.field, message: i.detail },
    })),
  });
}

async function labThresholds(
  tx: TxClient,
  labId: string,
): Promise<Partial<Record<Material, number>>> {
  const rows = await tx.labThreshold.findMany({ where: { labId } });
  return Object.fromEntries(rows.map((r) => [r.material, r.minOcclusalMm]));
}

const latestRunOf = (tx: TxClient, caseId: string) =>
  tx.qcRun.findFirst({ where: { caseId }, orderBy: { attempt: 'desc' } });

/** The material this case is measured against, and where it came from. */
function resolveMaterial(
  c: Case,
  merge: RxMerge | null,
): { material: Material | null; source: FieldSource | null } {
  if (c.materialSource !== null) {
    return { material: c.material, source: c.materialSource };
  }
  if (!merge?.resolved_material) return { material: null, source: null };
  return {
    material: toPrismaMaterial(merge.resolved_material),
    source:
      merge.material.source === 'structured'
        ? FieldSource.STRUCTURED
        : FieldSource.LLM,
  };
}

/**
 * Turns a QC run's two results, the clearance measurement and the Rx
 * extraction, into the case's QC result transition.
 */
@Injectable()
export class QcDecider {
  private readonly logger = new Logger(QcDecider.name);

  // Both injected explicitly: with a token on one parameter, a build without
  // decorator metadata (tsx) would leave the other undefined.
  constructor(
    @Inject(CaseTransitionsService)
    private readonly transitions: CaseTransitionsService,
    @Inject(DECISION_ROUTER) private readonly router: DecisionRouter,
  ) {}

  /**
   * Decides the latest QC run of a QC_RUNNING case. Both result jobs call this
   * after saving their result; every read happens under the case lock, so
   * whichever call comes last sees both results, and concurrent calls record
   * exactly one transition. `waiting` while the run has no clearance or the
   * case has neither an Rx extraction nor a technician-set material;
   * `skipped` once the case has left QC_RUNNING.
   */
  async decide(caseId: string): Promise<DecideResult> {
    let result = 'skipped' as DecideResult;
    await this.transitions.transitionWith(caseId, 'system', async (tx, c) => {
      if (c.status !== CaseStatus.QC_RUNNING) {
        result = 'skipped';
        return null;
      }
      const run = await latestRunOf(tx, caseId);
      const rx = await tx.rxExtraction.findUnique({ where: { caseId } });
      if (
        !run?.clearanceDoneAt ||
        run.minClearanceMm === null ||
        (!rx && c.materialSource !== FieldSource.TECHNICIAN)
      ) {
        result = 'waiting';
        return null;
      }
      const merge = rx ? (rx.response as RxExtractResponse).merge : null;
      const resolved = resolveMaterial(c, merge);
      const candidates = (merge?.candidate_materials ?? []).map(
        toPrismaMaterial,
      );
      const outcome = decideOutcome({
        minClearanceMm: run.minClearanceMm,
        resolvedMaterial: resolved.material,
        candidateMaterials: candidates,
        thresholds: await labThresholds(tx, c.labId),
        fallbackThresholdMm: DEFAULT_THRESHOLD_MM,
      });
      result = outcome.kind;
      // Every run that uses the extraction shows why the material is
      // unresolved; a technician-confirmed material settles the material ones.
      const issues = (merge?.issues ?? []).filter(
        (i) =>
          !(
            i.field === 'material' &&
            c.materialSource === FieldSource.TECHNICIAN
          ),
      );
      return {
        to: STATUS_OF[outcome.kind],
        payload: {
          qc_run_id: run.id,
          attempt: run.attempt,
          input_hash: run.inputHash,
          min_clearance_mm: run.minClearanceMm,
          min_point: run.minPoint,
          threshold_mm: outcome.thresholdMm,
          material: resolved.material,
          material_source: resolved.source,
          candidate_materials: candidates,
          rx_issues: issues.map((i) => `${i.type}:${i.field}`),
          engine_elapsed_ms: run.engineElapsedMs,
          warnings: run.warnings,
        },
        apply: async (t) => {
          if (outcome.kind === 'rx_review') {
            await t.case.update({
              where: { id: c.id },
              // A rescan's earlier run may have set one; none applies yet.
              data: { qcDoneAt: new Date(), qcError: null, thresholdMm: null },
            });
          } else {
            await applyQcOutcome(t, c, run, outcome, {
              openIssues: hasOpenRxIssues(
                rx && merge
                  ? { issues: merge.issues, confirmedBy: rx.confirmedBy }
                  : null,
                c.materialSource,
              ),
            });
            if (c.materialSource === null && resolved.material !== null) {
              await t.case.update({
                where: { id: c.id },
                data: {
                  material: resolved.material,
                  materialSource: resolved.source,
                },
              });
            }
          }
          await createRxFindings(t, c.id, run.id, issues);
        },
      };
    });
    if (result === 'flagged') await this.route(caseId);
    return result;
  }

  /**
   * A technician's material for a case in RX_REVIEW: measures the latest run
   * against that material's threshold and records the result, like decide.
   *
   * Also settles the Rx of a QC_PASSED case whose guarantee is PENDING_RX: the
   * status stays QC_PASSED, the guarantee becomes ELIGIBLE and the log gets a
   * QC_PASSED -> QC_PASSED event with kind `rx_confirmed`. A material the
   * measured clearance would not pass is refused there, since the case has
   * already passed.
   *
   * 409 for any other case (QC_RUNNING -> QC_FLAGGED is also a legal edge, so
   * the transition table alone would let it through).
   */
  async confirmMaterial(
    caseId: string,
    material: Material,
    confirmedBy: string,
  ): Promise<ConfirmResult> {
    let confirmed: ConfirmResult | undefined;
    await this.transitions.transitionWith(
      caseId,
      confirmedBy,
      async (tx, c) => {
        const pendingRx =
          c.status === CaseStatus.QC_PASSED &&
          c.guaranteeStatus === GuaranteeStatus.PENDING_RX;
        if (c.status !== CaseStatus.RX_REVIEW && !pendingRx) {
          throw new ConflictException(
            `Case ${caseId} is ${c.status}, not awaiting material confirmation`,
          );
        }
        const run = await latestRunOf(tx, caseId);
        if (run?.minClearanceMm == null) {
          throw new ConflictException(`Case ${caseId} has no measured QC run`);
        }
        const outcome = decideOutcome({
          minClearanceMm: run.minClearanceMm,
          resolvedMaterial: material,
          candidateMaterials: [],
          thresholds: await labThresholds(tx, c.labId),
          fallbackThresholdMm: DEFAULT_THRESHOLD_MM,
        });
        if (outcome.kind === 'rx_review') {
          throw new Error('unreachable: a resolved material always decides');
        }
        const settle = async (t: TxClient) => {
          await t.case.update({
            where: { id: c.id },
            data: { material, materialSource: FieldSource.TECHNICIAN },
          });
          await t.rxExtraction.updateMany({
            where: { caseId },
            data: { confirmedBy, confirmedAt: new Date() },
          });
        };
        if (pendingRx) {
          if (outcome.kind !== 'passed') {
            throw new ConflictException(
              `Case ${caseId} passed QC; ${run.minClearanceMm} mm does not clear the ${outcome.thresholdMm} mm ${material} threshold`,
            );
          }
          confirmed = {
            status: CaseStatus.QC_PASSED,
            material,
            thresholdMm: outcome.thresholdMm,
          };
          return {
            to: CaseStatus.QC_PASSED,
            payload: {
              kind: 'rx_confirmed',
              material,
              guarantee: GuaranteeStatus.ELIGIBLE,
            },
            // Leaves qcDoneAt and the rest of the timeline as they are.
            apply: async (t) => {
              await t.case.update({
                where: { id: c.id },
                data: {
                  thresholdMm: outcome.thresholdMm,
                  guaranteeStatus: GuaranteeStatus.ELIGIBLE,
                },
              });
              await settle(t);
            },
          };
        }
        const to = STATUS_OF[outcome.kind];
        confirmed = { status: to, material, thresholdMm: outcome.thresholdMm };
        return {
          to,
          payload: {
            material,
            confirmed_by: confirmedBy,
            threshold_mm: outcome.thresholdMm,
            min_clearance_mm: run.minClearanceMm,
          },
          apply: async (t) => {
            // This confirm settles the Rx, so nothing is left open.
            await applyQcOutcome(t, c, run, outcome, { openIssues: false });
            await settle(t);
          },
        };
      },
      { allowRxConfirmOnPassed: true },
    );
    if (!confirmed) throw new Error('unreachable: confirm always transitions');
    if (confirmed.status === CaseStatus.QC_FLAGGED) await this.route(caseId);
    return confirmed;
  }

  /**
   * Hands a just-flagged case to the router. A failure is logged, not thrown:
   * the case is already QC_FLAGGED, a retried job would only skip it, and the
   * sweeper routes flagged cases left behind.
   */
  private async route(caseId: string): Promise<void> {
    try {
      await this.router.route(caseId);
    } catch (err) {
      this.logger.error(
        `routing flagged case ${caseId} failed; left for the sweeper: ${String(err)}`,
      );
    }
  }
}
