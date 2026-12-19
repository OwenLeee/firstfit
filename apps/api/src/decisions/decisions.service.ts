import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { canonicalJson } from '../cases/case-hash.js';
import {
  CaseTransitionsService,
  type PlannedTransition,
} from '../cases/case-transitions.service.js';
import type { Decision } from '../generated/prisma/client.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  ApprovalMode,
  CaseStatus,
  DecisionStatus,
} from '../generated/prisma/enums.js';
import { PrismaService, type TxClient } from '../prisma/prisma.service.js';
import { type DecisionDraft, EngineClient } from '../qc/engine.client.js';
import { isPermanentEngineError } from '../qc/engine-error.js';
import { computeDecisionHash } from './decision-hash.js';
import {
  DecisionRouterService,
  FINDING_CASE_SELECT,
  findingContext,
  openFindings,
} from './decision-router.service.js';
import type {
  AutoSentPageDto,
  DentistLinkDto,
  SendDecisionRequestDto,
} from './dto.js';
import { dentistUrl, issueToken } from './magic-link.js';
import { isOptionKey, optionLabel, withOptionLabels } from './option-labels.js';
import { markRedrafting } from './redraft.js';
import {
  BODY_MAX_LENGTH,
  CONSEQUENCE_MAX_LENGTH,
  NAME_MAX_LENGTH,
  SUBJECT_MAX_LENGTH,
} from '../text-limits.js';

type EditedField = 'subject' | 'body' | 'options';

const isText = (v: unknown): v is string =>
  typeof v === 'string' && v.trim() !== '';

type SendRequest = Omit<SendDecisionRequestDto, 'options'> & {
  options: DecisionDraft['options'];
};

/**
 * The send request, checked by hand (the API has no global validation pipe).
 * A submitted label is ignored: each option keeps the fixed label for its key.
 */
function parseSend(raw: unknown): SendRequest {
  const b = (raw ?? {}) as Partial<SendDecisionRequestDto>;
  if (!isText(b.subject) || !isText(b.body) || !isText(b.reviewedBy)) {
    throw new BadRequestException(
      'subject, body and reviewedBy must be non-empty strings',
    );
  }
  if (
    b.subject.length > SUBJECT_MAX_LENGTH ||
    b.body.length > BODY_MAX_LENGTH ||
    b.reviewedBy.trim().length > NAME_MAX_LENGTH
  ) {
    throw new BadRequestException(
      `subject, body and reviewedBy must be at most ${SUBJECT_MAX_LENGTH}, ${BODY_MAX_LENGTH} and ${NAME_MAX_LENGTH} characters`,
    );
  }
  if (
    !Array.isArray(b.options) ||
    b.options.length === 0 ||
    !b.options.every(
      (o) =>
        o !== null &&
        typeof o === 'object' &&
        isOptionKey(o.key) &&
        isText(o.consequence),
    )
  ) {
    throw new BadRequestException(
      'options must be a non-empty list of { key, consequence }',
    );
  }
  if (b.options.some((o) => o.consequence.length > CONSEQUENCE_MAX_LENGTH)) {
    throw new BadRequestException(
      `each option consequence must be at most ${CONSEQUENCE_MAX_LENGTH} characters`,
    );
  }
  if (new Set(b.options.map((o) => o.key)).size !== b.options.length) {
    throw new BadRequestException('each option key may appear only once');
  }
  return {
    subject: b.subject,
    body: b.body,
    reviewedBy: b.reviewedBy.trim(),
    options: b.options.map((o) => ({
      key: o.key,
      label: optionLabel(o.key),
      consequence: o.consequence,
    })),
  };
}

const sameJson = (a: unknown, b: unknown) =>
  canonicalJson(a) === canonicalJson(b);

type AiDraftJson = { draft?: DecisionDraft } | null;

/** Technician actions on a decision request, link rotation and the auto-sent list. */
@Injectable()
export class DecisionsService {
  // Injected explicitly: scripts run under tsx, without decorator metadata.
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CaseTransitionsService)
    private readonly transitions: CaseTransitionsService,
    @Inject(EngineClient) private readonly engine: EngineClient,
    @Inject(DecisionRouterService)
    private readonly router: DecisionRouterService,
  ) {}

  private async latestDecision(
    db: Pick<TxClient, 'decision'>,
    caseId: string,
  ): Promise<Decision | null> {
    return db.decision.findFirst({
      where: { caseId },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async requireCase(caseId: string): Promise<void> {
    const c = await this.prisma.case.findUnique({
      where: { id: caseId },
      select: { id: true },
    });
    if (!c) throw new NotFoundException(`Case ${caseId} not found`);
  }

  /**
   * The technician's reviewed message goes to the dentist. The guardrail runs
   * over HTTP first, outside the transaction; the case and decision states
   * are then checked again under the case lock, so two sends record one.
   */
  async send(caseId: string, raw: unknown): Promise<DentistLinkDto> {
    const req = parseSend(raw);
    await this.requireCase(caseId);
    const seen = await this.latestDecision(this.prisma, caseId);
    if (!seen) throw new ConflictException('The case has no decision request');
    const aiDraft = seen.aiDraft as AiDraftJson;
    const message: DecisionDraft = {
      subject: req.subject,
      body: req.body,
      cited_findings: aiDraft?.draft?.cited_findings ?? seen.findingIds,
      options: req.options,
    };
    await this.checkGuardrail(caseId, seen, message);

    const sentAt = new Date();
    const { token, tokenHash, expiresAt } = issueToken(sentAt);
    await this.transitions.transitionWith(
      caseId,
      req.reviewedBy,
      async (tx, cur): Promise<PlannedTransition> => {
        const d = await this.latestDecision(tx, caseId);
        if (
          cur.status !== CaseStatus.PENDING_REVIEW ||
          d?.id !== seen.id ||
          d.status !== DecisionStatus.DRAFT_READY
        ) {
          throw new ConflictException(
            'The case has no reviewed draft waiting to be sent',
          );
        }
        // Compared with the labels the technician was shown, not as stored.
        const stored = (d.aiDraft as AiDraftJson)?.draft;
        const draft = stored ? withOptionLabels(stored) : undefined;
        const edited: EditedField[] = [];
        if (draft?.subject !== message.subject) edited.push('subject');
        if (draft?.body !== message.body) edited.push('body');
        if (!draft || !sameJson(draft.options, message.options)) {
          edited.push('options');
        }
        const hash = computeDecisionHash({
          caseId,
          qcRunId: d.qcRunId,
          approvalMode: d.approvalMode,
          policyId: d.policyId,
          templateId: d.templateId,
          templateVersion: d.templateVersion,
          language: d.language,
          findingIds: d.findingIds,
          finalMessage: message,
          sentAt: sentAt.toISOString(),
        });
        return {
          to: CaseStatus.AWAITING_DECISION,
          payload: {
            decision_id: d.id,
            decision_hash: hash,
            approval_mode: 'technician',
            reviewed_by: req.reviewedBy,
            edited_fields: edited,
          },
          apply: async (tx2) => {
            const { count } = await tx2.decision.updateMany({
              where: { id: d.id, status: DecisionStatus.DRAFT_READY },
              data: {
                status: DecisionStatus.SENT,
                finalMessage: message as unknown as Prisma.InputJsonObject,
                reviewedBy: req.reviewedBy,
                sentAt,
                tokenHash,
                tokenExpiresAt: expiresAt,
                hash,
              },
            });
            if (count === 0) {
              throw new ConflictException('The draft was already sent');
            }
            await tx2.case.update({
              where: { id: caseId },
              data: { notifiedAt: sentAt },
            });
          },
        };
      },
    );
    return {
      dentistUrl: dentistUrl(token),
      expiresAt: expiresAt.toISOString(),
    };
  }

  /** Runs the guardrail; failure is 422 with the violations, no engine is 503. */
  private async checkGuardrail(
    caseId: string,
    d: Decision,
    message: DecisionDraft,
  ): Promise<void> {
    const c = await this.prisma.case.findUniqueOrThrow({
      where: { id: caseId },
      select: FINDING_CASE_SELECT,
    });
    const findings = openFindings(
      await this.prisma.qcFinding.findMany({
        where: { id: { in: d.findingIds } },
        orderBy: { createdAt: 'asc' },
      }),
      c,
    );
    let result;
    try {
      result = await this.engine.checkMessage({
        findings: findings.map((f) => findingContext(f, c)),
        message,
      });
    } catch (err) {
      // The engine refused this message itself; a busy or unreachable engine
      // (408, 429, 5xx, network) is a temporary failure.
      if (isPermanentEngineError(err)) {
        throw new BadRequestException(
          'The message was rejected by the checker',
        );
      }
      throw new ServiceUnavailableException(
        'The message checker is unavailable',
      );
    }
    if (!result.passed) {
      throw new HttpException(
        { violations: result.violations },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }

  /** Asks for a new AI draft of the message under review. */
  async redraft(caseId: string): Promise<void> {
    await this.requireCase(caseId);
    const d = await this.latestDecision(this.prisma, caseId);
    const count = d
      ? await markRedrafting(this.prisma, d.id, {
          status: DecisionStatus.DRAFT_READY,
          case: { status: CaseStatus.PENDING_REVIEW },
        })
      : 0;
    if (!d || count === 0) {
      throw new ConflictException('The case has no draft to redo');
    }
    await this.router.sendDraftJob(d.id);
  }

  /**
   * A fresh link for the decision that is out with the dentist; the old one
   * stops working. Done under the case lock, as the sweep's expiry is, so a
   * link is never issued for a request the sweep is expiring. A link already
   * past its expiry is not renewed: the sweep moves that case to follow-up.
   */
  async rotateLink(caseId: string): Promise<DentistLinkDto> {
    await this.requireCase(caseId);
    const now = new Date();
    const { token, tokenHash, expiresAt } = issueToken(now);
    await this.prisma.$transaction(async (tx) => {
      await this.transitions.lockCase(tx, caseId);
      const d = await this.latestDecision(tx, caseId);
      if (!d || d.status !== DecisionStatus.SENT) {
        throw new ConflictException(
          'No request is out with the dentist, so there is no link to renew',
        );
      }
      if (d.tokenExpiresAt === null || d.tokenExpiresAt < now) {
        throw new ConflictException('The dentist link has already expired');
      }
      await tx.decision.update({
        where: { id: d.id },
        data: { tokenHash, tokenExpiresAt: expiresAt },
      });
    });
    await this.transitions.publishCurrentStatus(caseId);
    return {
      dentistUrl: dentistUrl(token),
      expiresAt: expiresAt.toISOString(),
    };
  }

  /** Requests sent by a pre-approved policy, newest first. */
  /**
   * One page of the requests sent automatically, newest first with the id
   * breaking ties; the count and the rows come from one repeatable-read
   * snapshot, so they agree.
   */
  async autoSent({
    page,
    pageSize,
  }: {
    page: number;
    pageSize: number;
  }): Promise<AutoSentPageDto> {
    const where = {
      approvalMode: ApprovalMode.AUTO_POLICY,
      sentAt: { not: null },
    };
    const skip = (page - 1) * pageSize;
    const { rows, total, numberOf } = await this.prisma.$transaction(
      async (tx) => {
        const total = await tx.decision.count({ where });
        // Past the last page there is nothing to read.
        const rows =
          skip >= total
            ? []
            : await tx.decision.findMany({
                where,
                orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
                skip,
                take: pageSize,
                include: {
                  case: {
                    select: {
                      toothFdi: true,
                      synthetic: true,
                      doctor: { select: { displayName: true } },
                    },
                  },
                },
              });
        const policyIds = [
          ...new Set(rows.flatMap((r) => (r.policyId ? [r.policyId] : []))),
        ];
        const policies = await tx.autoSendPolicy.findMany({
          where: { id: { in: policyIds } },
          select: { id: true, number: true },
        });
        return {
          rows,
          total,
          numberOf: new Map(policies.map((p) => [p.id, p.number])),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    const items = rows.map((r) => ({
      caseId: r.caseId,
      toothFdi: r.case.toothFdi,
      doctorName: r.case.doctor.displayName,
      policyNumber: r.policyId ? (numberOf.get(r.policyId) ?? null) : null,
      sentAt: r.sentAt!.toISOString(),
      status: r.status,
      choice: r.choice,
      synthetic: r.case.synthetic,
    }));
    return { items, total, page, pageSize };
  }
}
