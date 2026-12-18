import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DEFAULT_THRESHOLD_MM } from '../config.js';
import type { Case, CaseEvent } from '../generated/prisma/client.js';
import { CaseFileKind, CaseStatus } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QcQueue } from '../qc/qc.queue.js';
import { StorageService } from '../storage/storage.service.js';
import { verifyChain } from './case-hash.js';
import type {
  CaseDetailDto,
  CaseEventDto,
  CaseSummaryDto,
  Point3,
} from './dto.js';

/** QC results are recorded by the QC_RUNNING -> QC_PASSED | QC_FLAGGED transition. */
const QC_RESULT_FROM: CaseStatus = CaseStatus.QC_RUNNING;
const QC_RESULT_TO: CaseStatus[] = [
  CaseStatus.QC_PASSED,
  CaseStatus.QC_FLAGGED,
];
const isQcResult = (e: Pick<CaseEvent, 'fromStatus' | 'toStatus'>) =>
  e.fromStatus === QC_RESULT_FROM && QC_RESULT_TO.includes(e.toStatus);

function minClearanceOf(event: Pick<CaseEvent, 'payload'> | undefined) {
  const payload = event?.payload as { min_clearance_mm?: unknown } | undefined;
  return typeof payload?.min_clearance_mm === 'number'
    ? payload.min_clearance_mm
    : null;
}

function toSummary(
  c: Case,
  latestResult: Pick<CaseEvent, 'payload'> | undefined,
): CaseSummaryDto {
  return {
    id: c.id,
    status: c.status,
    toothFdi: c.toothFdi,
    minClearanceMm: minClearanceOf(latestResult),
    thresholdMm: c.thresholdMm ?? DEFAULT_THRESHOLD_MM,
    qcError: c.qcError,
    updatedAt: c.updatedAt.toISOString(),
  };
}

function pointOf(location: unknown): Point3 {
  return (location as { point: Point3 }).point;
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
        events: {
          where: { fromStatus: QC_RESULT_FROM, toStatus: { in: QC_RESULT_TO } },
          orderBy: { seq: 'desc' },
          take: 1,
          select: { payload: true },
        },
      },
    });
    return cases.map((c) => toSummary(c, c.events[0]));
  }

  async get(id: string): Promise<CaseDetailDto> {
    const c = await this.prisma.case.findUnique({
      where: { id },
      include: {
        files: { orderBy: { createdAt: 'desc' } },
        findings: { orderBy: { createdAt: 'desc' } },
        events: { orderBy: { seq: 'asc' } },
      },
    });
    if (!c) throw new NotFoundException(`Case ${id} not found`);

    // Files and findings are newest first, so find() picks the latest QC run's.
    const heatmap = c.files.find((f) => f.kind === CaseFileKind.HEATMAP);
    const opposing = c.files.find((f) => f.kind === CaseFileKind.OPPOSING_ARCH);
    const presign = (file: { storageKey: string } | undefined) =>
      file ? this.storage.presignGet(file.storageKey) : null;
    const latestResult = c.events.findLast(isQcResult);
    const clearance = c.findings.find((f) => f.type === 'CLEARANCE');

    return Object.assign(toSummary(c, latestResult), {
      findings: c.findings.flatMap((f) =>
        f.measuredMm === null || f.thresholdMm === null || f.location === null
          ? []
          : [
              {
                id: f.id,
                type: f.type,
                measuredMm: f.measuredMm,
                thresholdMm: f.thresholdMm,
                severity: f.severity,
                point: pointOf(f.location),
              },
            ],
      ),
      heatmapUrl: await presign(heatmap),
      heatmapFileId: heatmap?.id ?? null,
      opposingUrl: await presign(opposing),
      opposingFileId: opposing?.id ?? null,
      minPoint: clearance?.location ? pointOf(clearance.location) : null,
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
