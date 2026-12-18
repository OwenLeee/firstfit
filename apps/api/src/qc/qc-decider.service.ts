import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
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
  CONFIRM_KEY,
  type ConfirmedFields,
  confirmedFieldsOf,
  confirmableFields,
  openFieldsOf,
} from '../rx/confirm-fields.js';
import {
  ALREADY_CONFIRMED,
  missingFields,
  noFieldGiven,
  NOT_MEASURED,
  NOTHING_TO_CONFIRM,
  notConfirmableIn,
  notOpen,
  scanBelowMinimum,
  scanMeetsMinimum,
  toothNotScanned,
} from '../rx/confirm-reasons.js';
import { toPrismaMaterial } from '../rx/material.js';
import { decideOutcome, type DecideOutcome } from './decide.js';
import {
  hasOpenRxIssues,
  isSettledRxIssue,
  type RxField,
} from './guarantee.js';
import { DECISION_ROUTER, type DecisionRouter } from './decision-router.js';
import type { RxExtractResponse } from './engine.client.js';

export type DecideResult = 'waiting' | 'skipped' | DecideOutcome['kind'];

type ClearanceResult = Extract<DecideOutcome, { kind: 'passed' | 'flagged' }>;
type RxMerge = RxExtractResponse['merge'];
type RxIssue = RxMerge['issues'][number];

export type ConfirmResult = {
  status: CaseStatus;
  /** The case's material after the confirm; null only if it never had one. */
  material: Material | null;
  /** Null only for a waiting case that never had one (not expected). */
  thresholdMm: number | null;
};

/** A technician's Rx confirm: a value for each field it settles. */
export type RxConfirm = {
  fields: ConfirmedFields;
  confirmedBy: string;
};

/**
 * Statuses where a confirm is only recorded: the request has gone to the
 * dentist (or been answered), so the status, the message, the threshold,
 * the findings and the guarantee stay as they are. Once the dentist has
 * answered (READY_FOR_DESIGN, FOLLOW_UP) nothing is measured again, whatever
 * the guarantee: no threshold is written and no material is refused for the
 * clearance; the confirm only records what the lab settled for design.
 */
const RECORD_ONLY = new Set<CaseStatus>([
  CaseStatus.AWAITING_DECISION,
  CaseStatus.ON_HOLD,
  CaseStatus.READY_FOR_DESIGN,
  CaseStatus.FOLLOW_UP,
]);

/** Statuses where a confirm is taken without QC deciding anything. */
const WAITING = new Set<CaseStatus>([
  CaseStatus.PENDING_REVIEW,
  ...RECORD_ONLY,
]);

const given = (fields: ConfirmedFields, f: RxField) =>
  fields[CONFIRM_KEY[f]] !== undefined;

/**
 * 400 unless `fields` gives only fields in `confirmable`, at least one of
 * them, and in RX_REVIEW the material.
 */
function checkFieldsGiven(
  fields: ConfirmedFields,
  confirmable: RxField[],
  status: CaseStatus,
): void {
  const extra = (Object.keys(CONFIRM_KEY) as RxField[]).find(
    (f) => given(fields, f) && !confirmable.includes(f),
  );
  if (extra) throw new BadRequestException(notOpen(extra));
  if (status === CaseStatus.RX_REVIEW && !given(fields, 'material')) {
    throw new BadRequestException(missingFields(['material']));
  }
  if (!confirmable.some((f) => given(fields, f))) {
    throw new BadRequestException(noFieldGiven(confirmable));
  }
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
      // Every run that uses the extraction shows its open Rx questions; a
      // technician's confirm (or a material they set) settles them.
      const settled = {
        materialSource: c.materialSource,
        confirmed: confirmedFieldsOf(rx?.confirmedFields ?? null),
      };
      const issues = (merge?.issues ?? []).filter(
        (i) => !isSettledRxIssue(i, settled),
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
                  ? {
                      issues: merge.issues,
                      confirmedFields: rx.confirmedFields,
                    }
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
   * A technician's confirm of the case's Rx, under the case lock. It gives a
   * value for at least one field with an open issue and for no other (400
   * with a plain reason otherwise; see checkFieldsGiven), and settles the
   * fields it gives: who confirmed, when and the values are recorded on the
   * extraction (with those earlier confirms gave), and a confirmed material
   * is set on the case (source TECHNICIAN). A confirmed tooth must be the
   * case's tooth, the one the scan was measured on (400 otherwise). Fields
   * left open stay open for a later confirm.
   *
   * - RX_REVIEW: the material is required. Measures the latest run against
   *   its threshold and records the result, like decide; a pass is ELIGIBLE
   *   only if no Rx question is left open, otherwise PENDING_RX.
   * - QC_PASSED with the guarantee PENDING_RX: the guarantee becomes ELIGIBLE
   *   once no Rx question is left open; until then it stays PENDING_RX.
   *   A confirmed material the measured clearance would not pass is refused.
   * - PENDING_REVIEW: the draft is written again without the settled
   *   questions. A confirmed material makes the threshold the material's,
   *   and one the measured clearance would pass is refused: the flag would no
   *   longer hold. Without a material the threshold stays.
   * - AWAITING_DECISION, ON_HOLD, READY_FOR_DESIGN, FOLLOW_UP: recorded
   *   only. The request already sent (and the dentist's answer), the
   *   threshold, the findings and the guarantee stay as they are, even a
   *   guarantee still PENDING_RX: no material is refused for the clearance
   *   there. A rescan's QC uses the confirm.
   *
   * Outside RX_REVIEW the status stays and the log gets a same-status event
   * with kind `rx_confirmed` and exactly the `fields` this confirm settled.
   * Outside RX_REVIEW a confirm needs an open question on the Rx. Any refusal of the case's
   * state is a 409 with a plain reason; an already confirmed Rx or one with
   * no open question is named before the status.
   */
  async confirmRx(
    caseId: string,
    { fields, confirmedBy }: RxConfirm,
  ): Promise<ConfirmResult> {
    let confirmed: ConfirmResult | undefined;
    let redraft: string | null = null;
    const { material } = fields;
    await this.transitions.transitionWith(
      caseId,
      confirmedBy,
      async (tx, c) => {
        const rx = await tx.rxExtraction.findUnique({ where: { caseId } });
        const open = openFieldsOf(rx, c.materialSource);
        const pendingRx =
          c.status === CaseStatus.QC_PASSED &&
          c.guaranteeStatus === GuaranteeStatus.PENDING_RX;
        const waiting = WAITING.has(c.status);
        const alreadyConfirmed = rx?.confirmedBy != null;
        if (c.status !== CaseStatus.RX_REVIEW && !pendingRx && !waiting) {
          // With nothing open the Rx's state explains a refusal better than
          // the status; while a question is open (or the Rx is not read
          // yet) the status is the reason.
          const nothingOpen = open.length === 0;
          throw new ConflictException(
            nothingOpen &&
              (alreadyConfirmed ||
                (c.status === CaseStatus.QC_PASSED &&
                  c.materialSource === FieldSource.TECHNICIAN))
              ? ALREADY_CONFIRMED
              : nothingOpen && rx !== null
                ? NOTHING_TO_CONFIRM
                : notConfirmableIn(c.status),
          );
        }
        if ((waiting || pendingRx) && open.length === 0) {
          throw new ConflictException(
            alreadyConfirmed || c.materialSource === FieldSource.TECHNICIAN
              ? ALREADY_CONFIRMED
              : NOTHING_TO_CONFIRM,
          );
        }
        checkFieldsGiven(fields, confirmableFields(c.status, open), c.status);
        if (fields.toothFdi !== undefined && fields.toothFdi !== c.toothFdi) {
          throw new BadRequestException(
            toothNotScanned(c.toothFdi, fields.toothFdi),
          );
        }
        // The questions this confirm leaves for a later one.
        const leftOpen = open.some((f) => !given(fields, f));

        const settle = async (t: TxClient) => {
          if (material) {
            await t.case.update({
              where: { id: c.id },
              data: { material, materialSource: FieldSource.TECHNICIAN },
            });
          }
          await t.rxExtraction.updateMany({
            where: { caseId },
            data: {
              confirmedBy,
              confirmedAt: new Date(),
              // Kept with any fields an earlier confirm settled.
              confirmedFields: {
                ...confirmedFieldsOf(rx?.confirmedFields ?? null),
                ...fields,
              },
            },
          });
        };
        const event = {
          kind: 'rx_confirmed',
          fields,
          ...(material && { material }),
        };
        const after = (thresholdMm: number | null): ConfirmResult => ({
          status: c.status,
          material: material ?? c.material,
          thresholdMm,
        });

        if (RECORD_ONLY.has(c.status)) {
          confirmed = after(c.thresholdMm);
          return { to: c.status, payload: event, apply: settle };
        }

        const run = await latestRunOf(tx, caseId);
        if (run?.minClearanceMm == null) {
          throw new ConflictException(NOT_MEASURED);
        }
        // Only a confirmed material changes what the scan is measured against.
        const outcome = material
          ? decideOutcome({
              minClearanceMm: run.minClearanceMm,
              resolvedMaterial: material,
              candidateMaterials: [],
              thresholds: await labThresholds(tx, c.labId),
              fallbackThresholdMm: DEFAULT_THRESHOLD_MM,
            })
          : null;
        if (outcome?.kind === 'rx_review') {
          throw new Error('unreachable: a resolved material always decides');
        }

        if (pendingRx) {
          if (material && outcome && outcome.kind !== 'passed') {
            throw new ConflictException(scanBelowMinimum(material));
          }
          confirmed = after(outcome?.thresholdMm ?? c.thresholdMm);
          return {
            to: CaseStatus.QC_PASSED,
            payload: {
              ...event,
              ...(!leftOpen && { guarantee: GuaranteeStatus.ELIGIBLE }),
            },
            // Leaves qcDoneAt and the rest of the timeline as they are.
            apply: async (t) => {
              await t.case.update({
                where: { id: c.id },
                data: {
                  ...(!leftOpen && {
                    guaranteeStatus: GuaranteeStatus.ELIGIBLE,
                  }),
                  ...(outcome && { thresholdMm: outcome.thresholdMm }),
                },
              });
              await settle(t);
            },
          };
        }

        if (c.status === CaseStatus.PENDING_REVIEW) {
          if (material && outcome && outcome.kind !== 'flagged') {
            throw new ConflictException(scanMeetsMinimum(material));
          }
          const decision = await tx.decision.findFirst({
            where: { caseId },
            orderBy: { createdAt: 'desc' },
          });
          confirmed = after(outcome?.thresholdMm ?? c.thresholdMm);
          return {
            to: CaseStatus.PENDING_REVIEW,
            payload: {
              ...event,
              ...(outcome && { threshold_mm: outcome.thresholdMm }),
            },
            apply: async (t) => {
              if (outcome) {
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
              }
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

        // RX_REVIEW: checkFieldsGiven made the material required.
        if (!material || !outcome) {
          throw new Error('unreachable: a confirm in Rx review has a material');
        }
        const to = STATUS_OF[outcome.kind];
        confirmed = { status: to, material, thresholdMm: outcome.thresholdMm };
        return {
          to,
          payload: {
            fields,
            material,
            confirmed_by: confirmedBy,
            threshold_mm: outcome.thresholdMm,
            min_clearance_mm: run.minClearanceMm,
          },
          apply: async (t) => {
            // A pass is ELIGIBLE only if this confirm left nothing open.
            await applyQcOutcome(t, c, run, outcome, { openIssues: leftOpen });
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
