import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DEFAULT_THRESHOLD_MM } from '../config.js';
import type { AiDraftDto, DecisionDraftDto } from '../decisions/dto.js';
import { optionLabels, withOptionLabels } from '../decisions/option-labels.js';
import type {
  Case,
  Decision,
  Doctor,
  QcRun,
} from '../generated/prisma/client.js';
import type { RxExtractResponse } from '../qc/engine.client.js';
import { Prisma } from '../generated/prisma/client.js';
import { CaseStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { buildRemakeView } from '../remakes/evidence.js';
import { loadRemakeRows } from '../remakes/remakes.service.js';
import {
  confirmedFieldsOf,
  confirmableFields,
  SHADE_MAX_LENGTH,
  openFieldsOf,
} from '../rx/confirm-fields.js';
import { issuesForLab } from '../rx/issue-text.js';
import {
  asLabel,
  displayEngineMaterialName,
  materialLabel,
  materialLabels,
  mentionTooltip,
  toPrismaMaterial,
} from '../rx/material.js';
import { thresholdRange } from '../qc/decide.js';
import { QcQueue } from '../qc/qc.queue.js';
import { StorageService } from '../storage/storage.service.js';
import { verifyCaseLog } from './case-log.js';
import { CASE_VIEW_FILTER, type CaseListQuery } from './case-list-query.js';
import { REVIEW_STATUSES } from './case-state.js';
import { runFiles } from './run-files.js';
import { buildTimeline } from './timeline.js';
import type { Roi } from './case-transitions.service.js';
import type {
  CaseDetailDto,
  CaseEventDto,
  CasePageDto,
  CaseSummaryDto,
  RxMergeDto,
} from './dto.js';
import { toQcFindingDto } from './finding-dto.js';

type LatestRun = Pick<QcRun, 'minClearanceMm'> | undefined;

/** The latest QC run first; the detail view shows only that run. */
const latestRun = { orderBy: { attempt: 'desc' }, take: 1 } as const;

type CaseWithDoctor = Case & {
  doctor: Pick<Doctor, 'displayName'>;
  decisions: Pick<Decision, 'approvalMode'>[];
};

/** The latest decision first. */
const latestDecision = { orderBy: { createdAt: 'desc' }, take: 1 } as const;

const doctorName = { doctor: { select: { displayName: true } } } as const;

const iso = (d: Date | null) => d?.toISOString() ?? null;

type ThresholdRange = CaseSummaryDto['thresholdRangeMm'];

function toSummary(
  c: CaseWithDoctor,
  run: LatestRun,
  thresholdRangeMm: ThresholdRange,
): CaseSummaryDto {
  return {
    id: c.id,
    status: c.status,
    toothFdi: c.toothFdi,
    doctorName: c.doctor.displayName,
    doctorId: c.doctorId,
    guaranteeStatus: c.guaranteeStatus,
    minClearanceMm: run?.minClearanceMm ?? null,
    thresholdMm: c.thresholdMm ?? DEFAULT_THRESHOLD_MM,
    qcError: c.qcError,
    approvalMode: c.decisions[0]?.approvalMode ?? null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    shippedAt: iso(c.shippedAt),
    thresholdRangeMm,
    synthetic: c.synthetic,
  };
}

/** Each lab's threshold (mm) per material. */
type LabThresholds = Map<
  string,
  Partial<Record<Case['material'] & string, number>>
>;

/**
 * While the material is unresolved and QC has applied no threshold, the range
 * of thresholds the candidate materials (or every material) could still take.
 */
function unresolvedThresholdRange(
  c: Pick<Case, 'labId' | 'material' | 'thresholdMm'>,
  merge: RxExtractResponse['merge'] | null,
  thresholds: LabThresholds,
): ThresholdRange {
  if (c.thresholdMm !== null) return null;
  if (c.material !== null || merge?.resolved_material) return null;
  return thresholdRange(
    (merge?.candidate_materials ?? []).map(toPrismaMaterial),
    thresholds.get(c.labId) ?? {},
  );
}

/**
 * The stored merge with each issue also in plain words, or as what a
 * technician confirmed once settled.
 */
function withIssueText(
  merge: RxExtractResponse['merge'],
  c: Pick<Case, 'material' | 'materialSource'>,
  rx: { confirmedFields: unknown },
): RxMergeDto {
  return {
    ...merge,
    issues: issuesForLab(
      merge.issues,
      {
        materialSource: c.materialSource,
        confirmed: confirmedFieldsOf(rx.confirmedFields),
      },
      c.material,
    ),
  };
}

/** The engine's merge as the extraction stored it. */
function mergeOf(rx: { response: unknown }): RxExtractResponse['merge'] {
  return (rx.response as RxExtractResponse).merge;
}

/** The merged material value as a label on its own; null when unresolved. */
function mergedMaterialLabel(merge: RxExtractResponse['merge']): string | null {
  const value = merge.material.value;
  return value === null ? null : asLabel(displayEngineMaterialName(value));
}

/** The stored AI draft with each option's fixed label. */
function aiDraftWithLabels(ai: AiDraftDto | null): AiDraftDto | null {
  return ai?.draft
    ? Object.assign({}, ai, { draft: withOptionLabels(ai.draft) })
    : ai;
}

/** Read side of the lab case API, plus QC retry. */
@Injectable()
export class CasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly queue: QcQueue,
  ) {}

  /**
   * One page of the case list and its counts, read in one repeatable-read
   * snapshot so that the page, `total` and `reviewTotal` agree. Newest first
   * (by ship time in the shipped view), with the id breaking ties so that
   * every case is on exactly one page.
   */
  async list({
    page,
    pageSize,
    view,
    status,
  }: CaseListQuery): Promise<CasePageDto> {
    const needsReview = { status: { in: [...REVIEW_STATUSES] } };
    const filter = CASE_VIEW_FILTER[view];
    const where = {
      AND: [
        filter.statuses === null
          ? {}
          : { status: { in: [...filter.statuses] } },
        status === undefined ? {} : { status },
      ],
    };
    const orderBy =
      filter.order === 'shipped'
        ? [{ shippedAt: 'desc' as const }, { id: 'desc' as const }]
        : [{ createdAt: 'desc' as const }, { id: 'desc' as const }];
    const skip = (page - 1) * pageSize;
    const { cases, total, reviewTotal } = await this.prisma.$transaction(
      async (tx) => {
        const total = await tx.case.count({ where });
        const reviewTotal = await tx.case.count({ where: needsReview });
        // Past the last page there is nothing to read.
        const cases =
          skip >= total
            ? []
            : await tx.case.findMany({
                where,
                orderBy,
                skip,
                take: pageSize,
                include: {
                  ...doctorName,
                  decisions: {
                    ...latestDecision,
                    select: { approvalMode: true },
                  },
                  qcRuns: { ...latestRun, select: { minClearanceMm: true } },
                  rxExtraction: { select: { response: true } },
                },
              });
        return { cases, total, reviewTotal };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    const thresholds = await this.labThresholds();
    const items = cases.map((c) =>
      toSummary(
        c,
        c.qcRuns[0],
        unresolvedThresholdRange(
          c,
          c.rxExtraction ? mergeOf(c.rxExtraction) : null,
          thresholds,
        ),
      ),
    );
    return { items, total, page, pageSize, reviewTotal };
  }

  /**
   * Case list rows for any filter, in the given order: the same summary the
   * case list shows. Used where another page lists a few cases (a dentist's
   * newest cases).
   */
  async summaries(args: {
    where: Prisma.CaseWhereInput;
    orderBy: Prisma.CaseOrderByWithRelationInput[];
    take: number;
  }): Promise<CaseSummaryDto[]> {
    const cases = await this.prisma.case.findMany({
      ...args,
      include: {
        ...doctorName,
        decisions: { ...latestDecision, select: { approvalMode: true } },
        qcRuns: { ...latestRun, select: { minClearanceMm: true } },
        rxExtraction: { select: { response: true } },
      },
    });
    const thresholds = await this.labThresholds();
    return cases.map((c) =>
      toSummary(
        c,
        c.qcRuns[0],
        unresolvedThresholdRange(
          c,
          c.rxExtraction ? mergeOf(c.rxExtraction) : null,
          thresholds,
        ),
      ),
    );
  }

  async get(id: string): Promise<CaseDetailDto> {
    // One repeatable-read snapshot for the case, its events and its sent
    // decisions: the log check compares them, and transitions land tens of
    // milliseconds apart (flagged then auto-sent), so reads taken at
    // different moments could disagree on an untampered case. The case's
    // relations are separate queries, so they need the snapshot too.
    const { c, sentDecisions, remake } = await this.prisma.$transaction(
      async (tx) => {
        const c = await tx.case.findUnique({
          where: { id },
          include: {
            ...doctorName,
            decisions: latestDecision,
            rxExtraction: true,
            files: { orderBy: { createdAt: 'desc' } },
            qcRuns: {
              ...latestRun,
              include: { findings: { orderBy: { createdAt: 'asc' } } },
            },
            events: { orderBy: { seq: 'asc' } },
          },
        });
        const sentDecisions = await tx.decision.findMany({
          where: { caseId: id, sentAt: { not: null } },
        });
        const remake = c ? await loadRemakeRows(tx, c) : null;
        return { c, sentDecisions, remake };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    if (!c) throw new NotFoundException(`Case ${id} not found`);

    const run = c.qcRuns.at(0);
    // The files the latest run measured; before any run, the newest opposing arch.
    const meshes = await runFiles(this.storage, c.files, run);

    const rx = c.rxExtraction;
    const decision = c.decisions.at(0);
    const policy = decision?.policyId
      ? await this.prisma.autoSendPolicy.findUnique({
          where: { id: decision.policyId },
        })
      : null;
    const chain = verifyCaseLog(
      c.events,
      c.status,
      sentDecisions.map((d) => ({ ...d, sentAt: d.sentAt! })),
    );
    const range = unresolvedThresholdRange(
      c,
      rx ? mergeOf(rx) : null,
      await this.labThresholds(c.labId),
    );
    return Object.assign(toSummary(c, run, range), {
      material: c.material,
      materialName: c.material ? materialLabel(c.material) : null,
      materialSource: c.materialSource,
      timeline: buildTimeline(c, c.events),
      rx: rx
        ? {
            notes: c.rxNotes,
            structured: c.rxStructured as Record<string, unknown>,
            status: rx.status,
            mode: rx.mode,
            model: rx.model,
            latencyMs: rx.latencyMs,
            merge: withIssueText(mergeOf(rx), c, rx),
            // Extractions stored before the engine returned mentions have none.
            materialMentions: (
              (rx.response as unknown as Partial<RxExtractResponse>)
                .material_mentions ?? []
            ).map((m) => ({
              ...m,
              materialName: materialLabel(toPrismaMaterial(m.material)),
              tooltip: asLabel(mentionTooltip(m.text, m.material)),
            })),
            materialNames: materialLabels(),
            mergedMaterialName: mergedMaterialLabel(mergeOf(rx)),
            confirmedBy: rx.confirmedBy,
            confirmedFields:
              rx.confirmedFields === null
                ? null
                : confirmedFieldsOf(rx.confirmedFields),
            confirmFields: confirmableFields(
              c.status,
              openFieldsOf(rx, c.materialSource),
            ),
            shadeMaxLength: SHADE_MAX_LENGTH,
          }
        : null,
      roi: c.roi as unknown as Roi,
      qcRun: run
        ? {
            id: run.id,
            attempt: run.attempt,
            minClearanceMm: run.minClearanceMm,
          }
        : null,
      findings: (run?.findings ?? []).map(toQcFindingDto),
      ...meshes,
      decision: decision
        ? {
            id: decision.id,
            status: decision.status,
            approvalMode: decision.approvalMode,
            policy: policy
              ? {
                  number: policy.number,
                  name: policy.name,
                  approvedBy: policy.approvedBy,
                  approvedAt: policy.approvedAt.toISOString(),
                }
              : null,
            aiDraft: aiDraftWithLabels(decision.aiDraft as AiDraftDto | null),
            optionLabels: optionLabels(),
            draftError: decision.draftError,
            finalMessage: withOptionLabels(
              decision.finalMessage as DecisionDraftDto | null,
            ),
            reviewedBy: decision.reviewedBy,
            tokenExpiresAt: iso(decision.tokenExpiresAt),
            choice: decision.choice,
            decidedBy: decision.decidedBy,
            decidedAt: iso(decision.decidedAt),
          }
        : null,
      events: c.events.map((e): CaseEventDto => ({
        seq: e.seq,
        fromStatus: e.fromStatus,
        toStatus: e.toStatus,
        actor: e.actor,
        payload: e.payload as Record<string, unknown>,
        prevHash: e.prevHash,
        hash: e.hash,
        createdAt: e.createdAt.toISOString(),
      })),
      chain,
      remake: remake
        ? buildRemakeView({
            ...remake,
            thresholdMm: c.thresholdMm,
            chain,
          })
        : null,
    });
  }

  /**
   * While neither the case nor its Rx names a material and QC has applied no
   * threshold (Rx review, or QC still running for such a case), the range of
   * the lab's thresholds it could still be measured against; null otherwise.
   */
  /** Lab thresholds per material, for one lab or every lab. */
  private async labThresholds(labId?: string): Promise<LabThresholds> {
    const rows = await this.prisma.labThreshold.findMany({
      where: labId ? { labId } : {},
    });
    const out: LabThresholds = new Map();
    for (const r of rows) {
      out.set(r.labId, { ...out.get(r.labId), [r.material]: r.minOcclusalMm });
    }
    return out;
  }

  /**
   * Retries the work that failed for good (qcError set): the scan intake for
   * a case still RECEIVED or ON_HOLD, otherwise the QC job.
   */
  async retryQc(id: string): Promise<void> {
    const c = await this.prisma.case.findUnique({
      where: { id },
      select: { qcError: true, status: true },
    });
    if (!c) throw new NotFoundException(`Case ${id} not found`);
    if (c.qcError === null) {
      throw new ConflictException(`Case ${id} has no QC error to retry`);
    }
    if (c.status === CaseStatus.RECEIVED || c.status === CaseStatus.ON_HOLD) {
      await this.queue.resendIntake(id);
      return;
    }
    await this.queue.resend(id);
  }
}
