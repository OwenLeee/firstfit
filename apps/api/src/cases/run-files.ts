import type { CaseFile, QcRun } from '../generated/prisma/client.js';
import { CaseFileKind } from '../generated/prisma/enums.js';
import type { StorageService } from '../storage/storage.service.js';
import type { Point3 } from './dto.js';

export type RunFiles = {
  heatmapUrl: string | null;
  heatmapFileId: string | null;
  opposingUrl: string | null;
  opposingFileId: string | null;
  minPoint: Point3 | null;
};

/**
 * The heatmap and opposing arch a QC run measured, as presigned URLs, and the
 * run's minimum-clearance point. Without a run, the first opposing arch in
 * `files` (pass them newest first).
 */
export async function runFiles(
  storage: Pick<StorageService, 'presignGet'>,
  files: Pick<CaseFile, 'id' | 'kind' | 'storageKey'>[],
  run: Pick<QcRun, 'heatmapFileId' | 'opposingFileId' | 'minPoint'> | undefined,
): Promise<RunFiles> {
  const byId = (fileId: string | null | undefined) =>
    files.find((f) => f.id === fileId);
  const heatmap = byId(run?.heatmapFileId);
  const opposing = run
    ? byId(run.opposingFileId)
    : files.find((f) => f.kind === CaseFileKind.OPPOSING_ARCH);
  const presign = (file: { storageKey: string } | undefined) =>
    file ? storage.presignGet(file.storageKey) : null;
  return {
    heatmapUrl: await presign(heatmap),
    heatmapFileId: heatmap?.id ?? null,
    opposingUrl: await presign(opposing),
    opposingFileId: opposing?.id ?? null,
    minPoint: (run?.minPoint as Point3 | null | undefined) ?? null,
  };
}
