import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DEFAULT_THRESHOLD_MM } from '../config.js';
import type { AiDraftDto, DecisionDraftDto } from '../decisions/dto.js';
import type {
  Case,
  Decision,
  Doctor,
  QcRun,
} from '../generated/prisma/client.js';
import type { RxExtractResponse } from '../qc/engine.client.js';
import { CaseFileKind } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QcQueue } from '../qc/qc.queue.js';
import { StorageService } from '../storage/storage.service.js';
import { verifyChain } from './case-hash.js';
import type { Roi } from './case-transitions.service.js';
import type {
  CaseDetailDto,
  CaseEventDto,
  CaseSummaryDto,
  Point3,
  QcFindingDto,
} from './dto.js';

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

function toSummary(c: CaseWithDoctor, run: LatestRun): CaseSummaryDto {
  return {
    id: c.id,
    status: c.status,
    toothFdi: c.toothFdi,
    doctorName: c.doctor.displayName,
    guaranteeStatus: c.guaranteeStatus,
    minClearanceMm: run?.minClearanceMm ?? null,
    thresholdMm: c.thresholdMm ?? DEFAULT_THRESHOLD_MM,
    qcError: c.qcError,
    approvalMode: c.decisions[0]?.approvalMode ?? null,
    updatedAt: c.updatedAt.toISOString(),
  };
}

function pointOf(location: unknown): Point3 | null {
  return (location as { point?: Point3 } | null)?.point ?? null;
}

/** Read side of the lab case API, plus QC retry. */
@Injectable()
export class CasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly queue: QcQueue,
  ) {}

  async list(): Promise<CaseSummaryDto[]> {
    const cases = await this.prisma.case.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        ...doctorName,
        decisions: { ...latestDecision, select: { approvalMode: true } },
        qcRuns: { ...latestRun, select: { minClearanceMm: true } },
      },
    });
    return cases.map((c) => toSummary(c, c.qcRuns[0]));
  }

  async get(id: string): Promise<CaseDetailDto> {
    const c = await this.prisma.case.findUnique({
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
    if (!c) throw new NotFoundException(`Case ${id} not found`);

    const run = c.qcRuns.at(0);
    const fileById = (fileId: string | null | undefined) =>
      c.files.find((f) => f.id === fileId);
    const heatmap = fileById(run?.heatmapFileId);
    // The opposing arch the latest run measured; before any run, the newest one.
    const opposing = run
      ? fileById(run.opposingFileId)
      : c.files.find((f) => f.kind === CaseFileKind.OPPOSING_ARCH);
    const presign = (file: { storageKey: string } | undefined) =>
      file ? this.storage.presignGet(file.storageKey) : null;

    const rx = c.rxExtraction;
    const decision = c.decisions.at(0);
    const policy = decision?.policyId
      ? await this.prisma.autoSendPolicy.findUnique({
          where: { id: decision.policyId },
        })
      : null;
    return Object.assign(toSummary(c, run), {
      material: c.material,
      materialSource: c.materialSource,
      timeline: {
        scanSubmittedAt: c.scanSubmittedAt.toISOString(),
        ingestedAt: c.ingestedAt.toISOString(),
        qcDoneAt: iso(c.qcDoneAt),
        notifiedAt: iso(c.notifiedAt),
        decidedAt: iso(c.decidedAt),
      },
      rx: rx
        ? {
            notes: c.rxNotes,
            structured: c.rxStructured as Record<string, unknown>,
            status: rx.status,
            mode: rx.mode,
            model: rx.model,
            latencyMs: rx.latencyMs,
            merge: (rx.response as unknown as RxExtractResponse).merge,
            confirmedBy: rx.confirmedBy,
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
      findings: (run?.findings ?? []).map((f): QcFindingDto => ({
        id: f.id,
        type: f.type,
        measuredMm: f.measuredMm,
        thresholdMm: f.thresholdMm,
        severity: f.severity,
        point: pointOf(f.location),
        detail: (f.detail as QcFindingDto['detail']) ?? null,
      })),
      heatmapUrl: await presign(heatmap),
      heatmapFileId: heatmap?.id ?? null,
      opposingUrl: await presign(opposing),
      opposingFileId: opposing?.id ?? null,
      minPoint: (run?.minPoint as Point3 | null | undefined) ?? null,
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
            aiDraft: decision.aiDraft as AiDraftDto | null,
            draftError: decision.draftError,
            finalMessage: decision.finalMessage as DecisionDraftDto | null,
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
      chain: verifyChain(c.events),
    });
  }

  /** Re-enqueues QC for a case whose job failed for good (qcError set). */
  async retryQc(id: string): Promise<void> {
    const c = await this.prisma.case.findUnique({
      where: { id },
      select: { qcError: true },
    });
    if (!c) throw new NotFoundException(`Case ${id} not found`);
    if (c.qcError === null) {
      throw new ConflictException(`Case ${id} has no QC error to retry`);
    }
    await this.queue.resend(id);
  }
}
