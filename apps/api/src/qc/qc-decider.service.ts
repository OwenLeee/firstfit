import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { CaseTransitionsService } from '../cases/case-transitions.service.js';
import { DEFAULT_THRESHOLD_MM } from '../config.js';
import type { Case, QcRun } from '../generated/prisma/client.js';
import {
  CaseStatus,
  DecisionStatus,
  FieldSource,
  GuaranteeStatus,
  type Material,
  QcFindingType,
  Severity,
} from '../generated/prisma/enums.js';
import { markRedrafting } from '../decisions/redraft.js';
import type { TxClient } from '../prisma/prisma.service.js';
import {
  ALREADY_CONFIRMED,
  NOT_MEASURED,
  NOTHING_TO_CONFIRM,
  notConfirmableIn,
  scanBelowMinimum,
  scanMeetsMinimum,
} from '../rx/confirm-reasons.js';
import { toPrismaMaterial } from '../rx/material.js';
import { decideOutcome, type DecideOutcome } from './decide.js';
import { hasOpenRxIssues, isSettledRxIssue } from './guarantee.js';
import { DECISION_ROUTER, type DecisionRouter } from './decision-router.js';
import type { RxExtractResponse } from './engine.client.js';

export type DecideResult = 'waiting' | 'skipped' | DecideOutcome['kind'];

type ClearanceResult = Extract<DecideOutcome, { kind: 'passed' | 'flagged' }>;
type RxMerge = RxExtractResponse['merge'];
type RxIssue = RxMerge['issues'][number];

export type ConfirmResult = {
  status: CaseStatus;
  material: Material;
  /** Null only for a waiting case that never had one (not expected). */
  thresholdMm: number | null;
};

/** Statuses where a confirm is taken while the case waits on review or the dentist. */
const WAITING = new Set<CaseStatus>([
  CaseStatus.PENDING_REVIEW,
  CaseStatus.AWAITING_DECISION,
  CaseStatus.ON_HOLD,
]);

/** Whether the Rx still has a material issue no technician has settled. */
function hasOpenMaterialIssue(
  rx: { response: unknown; confirmedBy: string | null } | null,
  materialSource: FieldSource | null,
): boolean {
  if (!rx || rx.confirmedBy !== null) return false;
  const merge = (rx.response as RxExtractResponse).merge;
  return merge.issues.some(
    (i) => i.field === 'material' && !isSettledRxIssue(i, materialSource),
  );
}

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
        (i) => !isSettledRxIssue(i, c.materialSource),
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
   * A technician's material for the case, under the case lock. Every confirm
   * sets the material (source TECHNICIAN) and records who confirmed the Rx,
   * which settles its material issues.
   *
   * - RX_REVIEW: measures the latest run against the material's threshold and
   *   records the result, like decide.
   * - QC_PASSED with the guarantee PENDING_RX: the guarantee becomes ELIGIBLE.
   *   A material the measured clearance would not pass is refused.
   * - PENDING_REVIEW: the threshold becomes the material's, and the draft is
   *   written again without the material question. A material the measured
   *   clearance would pass is refused: the flag would no longer hold.
   * - AWAITING_DECISION, ON_HOLD: recorded only. The request already sent,
   *   the threshold and the findings stay as they are; a rescan's QC uses
   *   the material.
   *
   * Outside RX_REVIEW the status stays and the log gets a same-status event
   * with kind `rx_confirmed`. In the waiting statuses a confirm needs an open
   * material issue. Any refusal is a 409 with a plain reason; an already
   * confirmed material or an Rx with no material question is named before
   * the status.
   */
  async confirmMaterial(
    caseId: string,
    material: Material,
    confirmedBy: string,
  ): Promise<ConfirmResult> {
    let confirmed: ConfirmResult | undefined;
    let redraft: string | null = null;
    await this.transitions.transitionWith(
      caseId,
      confirmedBy,
      async (tx, c) => {
        const rx = await tx.rxExtraction.findUnique({ where: { caseId } });
        const pendingRx =
          c.status === CaseStatus.QC_PASSED &&
          c.guaranteeStatus === GuaranteeStatus.PENDING_RX;
        const waiting = WAITING.has(c.status);
        if (c.status !== CaseStatus.RX_REVIEW && !pendingRx && !waiting) {
          // The material's state explains a refusal better than the status:
          // the status is the reason only while a material question is open
          // (or the Rx is not read yet).
          throw new ConflictException(
            rx?.confirmedBy != null ||
              (c.status === CaseStatus.QC_PASSED &&
                c.materialSource === FieldSource.TECHNICIAN)
              ? ALREADY_CONFIRMED
              : rx !== null && !hasOpenMaterialIssue(rx, c.materialSource)
                ? NOTHING_TO_CONFIRM
                : notConfirmableIn(c.status),
          );
        }
        if (waiting && !hasOpenMaterialIssue(rx, c.materialSource)) {
          throw new ConflictException(
            rx?.confirmedBy != null ||
              c.materialSource === FieldSource.TECHNICIAN
              ? ALREADY_CONFIRMED
              : NOTHING_TO_CONFIRM,
          );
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

        if (
          c.status === CaseStatus.AWAITING_DECISION ||
          c.status === CaseStatus.ON_HOLD
        ) {
          confirmed = {
            status: c.status,
            material,
            thresholdMm: c.thresholdMm,
          };
          return {
            to: c.status,
            payload: { kind: 'rx_confirmed', material },
            apply: settle,
          };
        }

        const run = await latestRunOf(tx, caseId);
        if (run?.minClearanceMm == null) {
          throw new ConflictException(NOT_MEASURED);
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

        if (pendingRx) {
          if (outcome.kind !== 'passed') {
            throw new ConflictException(scanBelowMinimum(material));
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

        if (c.status === CaseStatus.PENDING_REVIEW) {
          if (outcome.kind !== 'flagged') {
            throw new ConflictException(scanMeetsMinimum(material));
          }
          const decision = await tx.decision.findFirst({
            where: { caseId },
            orderBy: { createdAt: 'desc' },
          });
          confirmed = {
            status: CaseStatus.PENDING_REVIEW,
            material,
            thresholdMm: outcome.thresholdMm,
          };
          return {
            to: CaseStatus.PENDING_REVIEW,
            payload: {
              kind: 'rx_confirmed',
              material,
              threshold_mm: outcome.thresholdMm,
            },
            apply: async (t) => {
              await t.case.update({
                where: { id: c.id },
                data: { thresholdMm: outcome.thresholdMm },
              });
              // The draft quotes the clearance finding's threshold.
              await t.qcFinding.updateMany({
                where: { qcRunId: run.id, type: QcFindingType.CLEARANCE },
                data: {
                  thresholdMm: outcome.thresholdMm,
                  ...(outcome.severity && { severity: outcome.severity }),
                },
              });
              await settle(t);
              if (
                decision?.status === DecisionStatus.DRAFT_READY ||
                decision?.status === DecisionStatus.DRAFTING
              ) {
                await markRedrafting(t, decision.id);
                redraft = decision.id;
              }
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
      { allowRxConfirm: true },
    );
    if (!confirmed) throw new Error('unreachable: confirm always transitions');
    if (redraft !== null) await this.sendDraftJob(redraft);
    if (confirmed.status === CaseStatus.QC_FLAGGED) await this.route(caseId);
    return confirmed;
  }

  /**
   * Queues the redraft a confirm asked for. A failure is logged, not thrown:
   * the confirm has committed and the sweep re-sends drafts left waiting.
   */
  private async sendDraftJob(decisionId: string): Promise<void> {
    try {
      await this.router.sendDraftJob(decisionId);
    } catch (err) {
      this.logger.error(
        `draft job for decision ${decisionId} not sent; left for the sweeper: ${String(err)}`,
      );
    }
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
