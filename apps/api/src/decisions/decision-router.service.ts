import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  CaseTransitionsService,
  type PlannedTransition,
} from '../cases/case-transitions.service.js';
import type { Prisma, QcFinding } from '../generated/prisma/client.js';
import {
  ApprovalMode,
  CaseStatus,
  DecisionStatus,
  FieldSource,
  type Material,
  QcFindingType,
} from '../generated/prisma/enums.js';
import { BossService } from '../jobs/boss.service.js';
import { QUEUES } from '../jobs/queues.js';
import { PrismaService, type TxClient } from '../prisma/prisma.service.js';
import type { DecisionRouter, RouteResult } from '../qc/decision-router.js';
import { confirmedFieldsOf, isSettledRxIssue } from '../qc/guarantee.js';
import {
  EngineClient,
  type FindingContext,
  type RenderResponse,
  type RxExtractResponse,
} from '../qc/engine.client.js';
import { findingText } from '../rx/issue-text.js';
import { type EngineMaterial, fromPrismaMaterial } from '../rx/material.js';
import {
  type AutoPolicyInput,
  matchAutoPolicy,
  type PolicyLite,
  type ReviewReason,
  reviewReason,
} from './auto-policy.js';
import { computeDecisionHash } from './decision-hash.js';
import { issueToken } from './magic-link.js';

/** The fields of a QC finding that routing and drafting read. */
type FindingRow = Pick<
  QcFinding,
  'id' | 'type' | 'severity' | 'measuredMm' | 'thresholdMm' | 'detail'
>;

/**
 * The run's findings the dentist still has to hear about. An Rx finding is
 * settled once a technician's confirm gave its field, and a material one once
 * a technician set the material (see isSettledRxIssue).
 */
export function openFindings<T extends Pick<FindingRow, 'type' | 'detail'>>(
  findings: T[],
  c: SettledCase,
): T[] {
  const settled = {
    materialSource: c.materialSource,
    confirmed: confirmedFieldsOf(c.rxExtraction?.confirmedFields ?? null),
  };
  return findings.filter(
    (f) =>
      f.type === QcFindingType.CLEARANCE ||
      !isSettledRxIssue(
        { field: (f.detail as { field?: string } | null)?.field ?? '' },
        settled,
      ),
  );
}

/**
 * What openFindings reads of a case. The extraction is required (null when
 * the case has none), so a caller cannot leave it out of its select.
 */
export type SettledCase = {
  materialSource: FieldSource | null;
  rxExtraction: { confirmedFields: unknown } | null;
};

const CONTEXT_TYPE: Record<QcFindingType, FindingContext['type']> = {
  CLEARANCE: 'clearance',
  RX_MISSING: 'rx_missing',
  RX_CONFLICT: 'rx_conflict',
  RX_LOW_CONFIDENCE: 'rx_low_confidence',
};

/** The case fields a finding's message context reads. */
export type FindingCase = {
  toothFdi: number;
  material: Material | null;
  rxExtraction?: { response: unknown } | null;
};

/** The materials the case's Rx is in two minds about, form first. */
function candidateMaterials(c: FindingCase): EngineMaterial[] {
  const merge = (c.rxExtraction?.response as RxExtractResponse | undefined)
    ?.merge;
  return merge?.candidate_materials ?? [];
}

/**
 * A finding as the engine's message endpoints take it. A material conflict
 * carries the materials in dispute, so the drafter need not read them from
 * the detail text. The detail is the plain issue text (the same words the lab
 * reads), never the engine's raw wording.
 */
export function findingContext(f: FindingRow, c: FindingCase): FindingContext {
  const detail = f.detail as { message?: string; field?: string } | null;
  const candidates =
    f.type === QcFindingType.RX_CONFLICT && detail?.field === 'material'
      ? candidateMaterials(c)
      : [];
  return {
    id: f.id,
    type: CONTEXT_TYPE[f.type],
    tooth_fdi: c.toothFdi,
    measured_mm: f.measuredMm,
    threshold_mm: f.thresholdMm,
    material: c.material === null ? null : fromPrismaMaterial(c.material),
    detail:
      (detail?.field !== undefined && detail.message !== undefined
        ? findingText(f.type, { field: detail.field, message: detail.message })
        : null) ??
      detail?.message ??
      null,
    ...(candidates.length > 0 && { candidate_materials: candidates }),
  };
}

/** What findingContext needs of a case, as a Prisma select. */
export const FINDING_CASE_SELECT = {
  toothFdi: true,
  material: true,
  materialSource: true,
  rxExtraction: {
    select: { response: true, confirmedAt: true, confirmedFields: true },
  },
} as const;

const latestRunOf = (tx: TxClient, caseId: string) =>
  tx.qcRun.findFirst({
    where: { caseId },
    orderBy: { attempt: 'desc' },
    select: { id: true },
  });

/**
 * Sends a flagged case on: straight to the dentist when a pre-approved policy
 * covers it and its template passes the guardrail, otherwise to technician
 * review with a draft written in the background.
 */
@Injectable()
export class DecisionRouterService implements DecisionRouter {
  private readonly logger = new Logger(DecisionRouterService.name);

  // Injected explicitly: scripts run under tsx, without decorator metadata.
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CaseTransitionsService)
    private readonly transitions: CaseTransitionsService,
    @Inject(EngineClient) private readonly engine: EngineClient,
    @Inject(BossService) private readonly boss: BossService,
  ) {}

  /**
   * Idempotent: `skipped` unless the case is QC_FLAGGED, checked again under
   * the case lock, so concurrent calls record one decision and one transition.
   * The template is rendered over HTTP before the transaction; the policy is
   * read again under the lock, so one switched off meanwhile still routes to
   * review.
   */
  async route(caseId: string): Promise<RouteResult> {
    const c = await this.prisma.case.findUnique({
      where: { id: caseId },
      include: {
        doctor: true,
        rxExtraction: { select: { confirmedFields: true } },
      },
    });
    if (c?.status !== CaseStatus.QC_FLAGGED) return 'skipped';
    const run = await latestRunOf(this.prisma, caseId);
    if (!run) throw new Error(`flagged case ${caseId} has no QC run`);
    const findings = openFindings(
      await this.prisma.qcFinding.findMany({
        where: { qcRunId: run.id },
        orderBy: { createdAt: 'asc' },
      }),
      c,
    );
    const policies: PolicyLite[] = await this.prisma.autoSendPolicy.findMany({
      where: { labId: c.labId },
      orderBy: { number: 'asc' },
    });
    const input: AutoPolicyInput = {
      findings,
      material: c.material,
      materialSource: c.materialSource,
      doctor: {
        language: c.doctor.language,
        prefersCall: c.doctor.prefersCall,
      },
      policies,
    };
    const findingIds = findings.map((f) => f.id);
    const base = {
      caseId,
      qcRunId: run.id,
      findingIds,
      language: c.doctor.language,
    };

    const policy = matchAutoPolicy(input);
    let reason: ReviewReason = reviewReason(input);
    let rendered: RenderResponse | null = null;
    if (policy) {
      const r = await this.render(caseId, policy, findings[0], c);
      if (r === 'unavailable') {
        reason = 'template_unavailable';
      } else if (!r?.guardrail.passed) {
        reason = 'template_failed_guardrail';
      } else {
        rendered = r;
      }
    }

    const decisionId = randomUUID();
    let routed = 'skipped' as RouteResult;
    await this.transitions.transitionWith(caseId, 'system', async (tx, cur) => {
      if (cur.status !== CaseStatus.QC_FLAGGED) return null;
      // A later run (after a rescan) is routed by its own call.
      if ((await latestRunOf(tx, caseId))?.id !== run.id) return null;
      if (policy && rendered) {
        const current = await tx.autoSendPolicy.findUnique({
          where: { id: policy.id },
          select: { enabled: true },
        });
        if (current?.enabled) {
          routed = 'auto';
          return autoSend(decisionId, base, policy, rendered);
        }
        reason = 'policy_disabled';
      }
      routed = 'review';
      return toReview(decisionId, base, reason);
    });

    if (routed === 'review') {
      await this.sendDraftJob(decisionId);
    }
    return routed;
  }

  /**
   * The policy's template for the finding: null if the case lacks the values
   * it needs, 'unavailable' if the engine call itself failed (unreachable or
   * timed out).
   */
  private async render(
    caseId: string,
    policy: PolicyLite,
    finding: FindingRow,
    c: { toothFdi: number; material: Material | null },
  ): Promise<RenderResponse | 'unavailable' | null> {
    if (
      c.material === null ||
      finding.measuredMm === null ||
      finding.thresholdMm === null
    ) {
      return null;
    }
    try {
      return await this.engine.renderMessage({
        template_id: policy.templateId,
        version: policy.templateVersion,
        // The engine's templates are English only; the policy matched the
        // doctor's language, so any other fails here and goes to review.
        language: policy.language as 'en',
        finding_id: finding.id,
        values: {
          tooth_fdi: c.toothFdi,
          measured_mm: finding.measuredMm,
          threshold_mm: finding.thresholdMm,
          material: fromPrismaMaterial(c.material),
        },
      });
    } catch (err) {
      this.logger.warn(
        `rendering policy #${policy.number} for case ${caseId} failed: ${String(err)}`,
      );
      return 'unavailable';
    }
  }

  /**
   * Queues the draft for a review decision; one job per decision. Null when a
   * job for it is still queued or running (the queue holds one per key): that
   * job drafts it if it is still DRAFTING, else the sweep re-sends later.
   */
  async sendDraftJob(decisionId: string): Promise<string | null> {
    const id = await this.boss.send(
      QUEUES.messageDraft,
      { decisionId },
      { singletonKey: decisionId },
    );
    if (id === null) {
      this.logger.warn(
        `draft job for decision ${decisionId} not sent: one is still queued or running`,
      );
    }
    return id;
  }
}

type DecisionBase = {
  caseId: string;
  qcRunId: string;
  findingIds: string[];
  language: string;
};

/** QC_FLAGGED -> AWAITING_DECISION with the rendered template, sent now. */
function autoSend(
  id: string,
  base: DecisionBase,
  policy: PolicyLite,
  rendered: RenderResponse,
): PlannedTransition {
  const sentAt = new Date();
  // The raw token is not kept: the lab reissues the link when it needs one.
  const { tokenHash, expiresAt } = issueToken(sentAt);
  const finalMessage = rendered.message;
  const hash = computeDecisionHash({
    ...base,
    approvalMode: ApprovalMode.AUTO_POLICY,
    policyId: policy.id,
    templateId: policy.templateId,
    templateVersion: policy.templateVersion,
    finalMessage,
    sentAt: sentAt.toISOString(),
  });
  return {
    to: CaseStatus.AWAITING_DECISION,
    payload: {
      decision_id: id,
      decision_hash: hash,
      approval_mode: 'auto_policy',
      policy_id: policy.id,
      policy_number: policy.number,
      template_id: policy.templateId,
      template_version: policy.templateVersion,
    },
    apply: async (tx) => {
      await tx.decision.create({
        data: {
          id,
          ...base,
          status: DecisionStatus.SENT,
          approvalMode: ApprovalMode.AUTO_POLICY,
          policyId: policy.id,
          templateId: policy.templateId,
          templateVersion: policy.templateVersion,
          finalMessage: finalMessage as unknown as Prisma.InputJsonObject,
          sentAt,
          tokenHash,
          tokenExpiresAt: expiresAt,
          hash,
        },
      });
      await tx.case.update({
        where: { id: base.caseId },
        data: { notifiedAt: sentAt },
      });
    },
  };
}

/** QC_FLAGGED -> PENDING_REVIEW with an empty decision the draft job fills. */
function toReview(
  id: string,
  base: DecisionBase,
  reason: ReviewReason,
): PlannedTransition {
  return {
    to: CaseStatus.PENDING_REVIEW,
    payload: { decision_id: id, reason },
    apply: async (tx) => {
      await tx.decision.create({
        data: {
          id,
          ...base,
          status: DecisionStatus.DRAFTING,
          approvalMode: ApprovalMode.TECHNICIAN,
          draftRequestedAt: new Date(),
        },
      });
    },
  };
}
