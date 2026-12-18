import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DEFAULT_THRESHOLD_MM } from '../config.js';
import type { Case, QcRun } from '../generated/prisma/client.js';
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

function toSummary(c: Case, run: LatestRun): CaseSummaryDto {
  return {
    id: c.id,
    status: c.status,
    toothFdi: c.toothFdi,
    minClearanceMm: run?.minClearanceMm ?? null,
    thresholdMm: c.thresholdMm ?? DEFAULT_THRESHOLD_MM,
    qcError: c.qcError,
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
        qcRuns: { ...latestRun, select: { minClearanceMm: true } },
      },
    });
    return cases.map((c) => toSummary(c, c.qcRuns[0]));
  }

  async get(id: string): Promise<CaseDetailDto> {
    const c = await this.prisma.case.findUnique({
      where: { id },
      include: {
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

    return Object.assign(toSummary(c, run), {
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
      })),
      heatmapUrl: await presign(heatmap),
      heatmapFileId: heatmap?.id ?? null,
      opposingUrl: await presign(opposing),
      opposingFileId: opposing?.id ?? null,
      minPoint: (run?.minPoint as Point3 | null | undefined) ?? null,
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
