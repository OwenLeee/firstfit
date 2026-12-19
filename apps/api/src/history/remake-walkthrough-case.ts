import { createHash } from 'node:crypto';
import { buildEventChain } from '../cases/event-chain.js';
import type { Roi } from '../cases/case-transitions.service.js';
import { computeDecisionHash } from '../decisions/decision-hash.js';
import { MAGIC_LINK_TTL_HOURS } from '../decisions/magic-link.js';
import { Prisma } from '../generated/prisma/client.js';
import {
  ApprovalMode,
  CaseFileKind,
  CaseStatus,
  DecidedBy,
  DecisionChoice,
  DecisionStatus,
  FieldSource,
  GuaranteeStatus,
  Material,
  QcFindingType,
} from '../generated/prisma/enums.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { clearanceOutcome } from '../qc/decide.js';
import type { EngineClient } from '../qc/engine.client.js';
import { REFERENCE_IDS } from '../reference/reference-data.js';
import { fromPrismaMaterial } from '../rx/material.js';
import type { StorageService } from '../storage/storage.service.js';

/** The shipped case on the flagged real scan that comes back as a remake. */
export const REMAKE_WALKTHROUGH_CASE_ID =
  '7d3a91c4-5b2e-4f08-9a61-2c8e0b4f6d17';

/** Where the seed uploads the flagged scan (prep.stl, opposing.stl, case.json). */
export const FLAGGED_SCAN_PREFIX = 'scenarios/flagged/';

const MINUTE = 60_000;
const THRESHOLD_MM = 1.0;
const SHIPPED_BY = 'J. Park';

const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/** `hours`:`minutes` local time on the calendar day `days` before `anchor`. */
function localTimeBefore(
  anchor: Date,
  days: number,
  hours: number,
  minutes: number,
): Date {
  const d = new Date(anchor);
  d.setDate(d.getDate() - days);
  d.setHours(hours, minutes, 0, 0);
  return d;
}

/**
 * The walkthrough case's times, at fixed local times of day whatever the
 * hour the seed runs: scanned and ingested at 16:38 29 days before `anchor`,
 * QC within seconds, the request sent at 16:42, the dentist's Proceed at
 * 09:17 the next morning, shipped at 15:30 21 days before `anchor`. The
 * newest history case ships at least 22 days before, so this one stays the
 * newest shipped.
 */
export function walkthroughTimes(anchor: Date) {
  const scannedAt = localTimeBefore(anchor, 29, 16, 38);
  const ingestedAt = new Date(scannedAt.getTime() + 20_000);
  const startedAt = new Date(ingestedAt.getTime() + 3_000);
  const measuredAt = new Date(startedAt.getTime() + 8_000);
  return {
    scannedAt,
    ingestedAt,
    startedAt,
    measuredAt,
    flaggedAt: new Date(measuredAt.getTime() + 400),
    sentAt: localTimeBefore(anchor, 29, 16, 42),
    decidedAt: localTimeBefore(anchor, 28, 9, 17),
    shippedAt: localTimeBefore(anchor, 21, 15, 30),
  };
}

/** A fixed v4-shaped id for one of the case's rows, so every seed gives the same ids. */
function rowIdOf(caseId: string, name: string): string {
  const b = createHash('sha256').update(`${caseId}:${name}`).digest();
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.subarray(0, 16).toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Dr. A. Lee's zirconia crown on tooth 36, made from the flagged real scan:
 * measured by the engine (a real run and its heatmap), auto-sent under
 * policy #3 with the engine's rendered message 29 days before `anchor`,
 * answered Proceed as is by the dentist the next morning, and shipped 21
 * days before `anchor` (times in `walkthroughTimes`), so it is the newest shipped case and a remake can be
 * logged on it. Every time is back-dated from `anchor`; the decision's hash
 * is recorded in the event that sent it, so its log check passes. Labelled
 * synthetic. `scanPrefix` is where the scan files are read from; `caseId`
 * (default REMAKE_WALKTHROUGH_CASE_ID) names the case and its storage keys,
 * so a test can write one that never touches the walkthrough case's files.
 */
export async function seedRemakeWalkthroughCase(deps: {
  prisma: PrismaService;
  storage: Pick<StorageService, 'copyObject' | 'getObject'>;
  engine: Pick<EngineClient, 'clearance' | 'renderMessage'>;
  anchor: Date;
  scanPrefix?: string;
  caseId?: string;
}): Promise<void> {
  const { prisma, storage, engine } = deps;
  const prefix = deps.scanPrefix ?? FLAGGED_SCAN_PREFIX;
  const caseId = deps.caseId ?? REMAKE_WALKTHROUGH_CASE_ID;
  const rowId = (name: string) => rowIdOf(caseId, name);

  const scan = JSON.parse(
    new TextDecoder().decode(await storage.getObject(`${prefix}case.json`)),
  ) as { roi: Roi; toothFdi: number };
  const files: {
    id: string;
    kind: CaseFileKind;
    storageKey: string;
    sha256: string;
  }[] = [];
  for (const [name, kind] of [
    ['prep.stl', CaseFileKind.PREP_ARCH],
    ['opposing.stl', CaseFileKind.OPPOSING_ARCH],
  ] as const) {
    const key = `cases/${caseId}/seed/${name}`;
    const bytes = await storage.getObject(`${prefix}${name}`);
    await storage.copyObject(`${prefix}${name}`, key);
    files.push({
      id: rowId(name),
      kind,
      storageKey: key,
      sha256: sha256(bytes),
    });
  }
  const [prep, opposing] = files;

  const measured = await engine.clearance({
    prep_key: prep.storageKey,
    opposing_key: opposing.storageKey,
    roi: scan.roi,
  });
  const outcome = clearanceOutcome(measured.min_clearance_mm, THRESHOLD_MM);
  if (outcome.kind !== 'flagged') {
    throw new Error(
      `The flagged scan measured ${measured.min_clearance_mm} mm, not below ${THRESHOLD_MM} mm`,
    );
  }
  const runId = rowId('run');
  const findingId = rowId('finding');
  const decisionId = rowId('decision');
  const heatmapId = rowId('heatmap');
  const rendered = await engine.renderMessage({
    template_id: 'clearance-below-threshold',
    version: 1,
    language: 'en',
    finding_id: findingId,
    values: {
      tooth_fdi: scan.toothFdi,
      measured_mm: measured.min_clearance_mm,
      threshold_mm: THRESHOLD_MM,
      material: fromPrismaMaterial(Material.ZIRCONIA),
    },
  });

  // Back-dated times, in order. The case's own fields and its events use
  // the same times, so the timeline and the event log agree.
  const {
    scannedAt,
    ingestedAt: createdAt,
    startedAt,
    measuredAt,
    flaggedAt,
    sentAt,
    decidedAt,
    shippedAt,
  } = walkthroughTimes(deps.anchor);

  const finalMessage = rendered.message;
  const base = {
    caseId,
    qcRunId: runId,
    approvalMode: ApprovalMode.AUTO_POLICY,
    policyId: REFERENCE_IDS.policy3,
    templateId: 'clearance-below-threshold',
    templateVersion: 1,
    language: 'en',
    findingIds: [findingId],
    finalMessage,
  };
  const hash = computeDecisionHash({ ...base, sentAt: sentAt.toISOString() });
  const synthetic = { synthetic: true };
  const events = buildEventChain(caseId, [
    {
      from: null,
      to: CaseStatus.RECEIVED,
      actor: 'portal',
      payload: synthetic,
      at: createdAt,
    },
    {
      from: CaseStatus.RECEIVED,
      to: CaseStatus.QC_RUNNING,
      actor: 'portal',
      payload: synthetic,
      at: startedAt,
    },
    {
      from: CaseStatus.QC_RUNNING,
      to: CaseStatus.QC_FLAGGED,
      actor: 'system',
      payload: {
        qc_run_id: runId,
        attempt: 1,
        input_hash: measured.input_hash,
        min_clearance_mm: measured.min_clearance_mm,
        min_point: measured.min_point,
        threshold_mm: THRESHOLD_MM,
        material: Material.ZIRCONIA,
        material_source: FieldSource.STRUCTURED,
        candidate_materials: [],
        rx_issues: [],
        engine_elapsed_ms: measured.elapsed_ms,
        warnings: measured.warnings,
        ...synthetic,
      },
      at: flaggedAt,
    },
    {
      from: CaseStatus.QC_FLAGGED,
      to: CaseStatus.AWAITING_DECISION,
      actor: 'system',
      payload: {
        decision_id: decisionId,
        decision_hash: hash,
        approval_mode: 'auto_policy',
        policy_id: REFERENCE_IDS.policy3,
        policy_number: 3,
        template_id: 'clearance-below-threshold',
        template_version: 1,
        ...synthetic,
      },
      at: sentAt,
    },
    {
      from: CaseStatus.AWAITING_DECISION,
      to: CaseStatus.READY_FOR_DESIGN,
      actor: 'dentist',
      payload: {
        decision_id: decisionId,
        choice: DecisionChoice.PROCEED,
        decided_by: DecidedBy.DENTIST,
        ...synthetic,
      },
      at: decidedAt,
    },
    {
      from: CaseStatus.READY_FOR_DESIGN,
      to: CaseStatus.SHIPPED,
      actor: SHIPPED_BY,
      payload: {
        kind: 'shipped',
        shipped_by: SHIPPED_BY,
        guarantee_status: GuaranteeStatus.EXCLUDED,
        ...synthetic,
      },
      at: shippedAt,
    },
  ]);

  await prisma.$transaction(async (tx) => {
    await tx.case.create({
      data: {
        id: caseId,
        status: CaseStatus.SHIPPED,
        labId: REFERENCE_IDS.lab,
        doctorId: REFERENCE_IDS.doctorLee,
        toothFdi: scan.toothFdi,
        roi: scan.roi as unknown as Prisma.InputJsonObject,
        thresholdMm: THRESHOLD_MM,
        rxStructured: {
          fdi: scan.toothFdi,
          restoration_type: 'crown',
          material: 'zirconia',
          shade: 'A2',
        },
        rxNotes: `#${scan.toothFdi} zirconia crown, A2`,
        material: Material.ZIRCONIA,
        materialSource: FieldSource.STRUCTURED,
        guaranteeStatus: GuaranteeStatus.EXCLUDED,
        guaranteeExcludedFindingId: findingId,
        scanSubmittedAt: scannedAt,
        ingestedAt: createdAt,
        qcDoneAt: flaggedAt,
        notifiedAt: sentAt,
        decidedAt,
        shippedAt,
        synthetic: true,
        createdAt,
        updatedAt: shippedAt,
      },
    });
    await tx.caseFile.createMany({
      data: [
        ...files.map((f) => ({ ...f, caseId, createdAt })),
        {
          id: heatmapId,
          caseId,
          kind: CaseFileKind.HEATMAP,
          storageKey: measured.heatmap_key,
          sha256: measured.input_hash,
          createdAt: measuredAt,
        },
      ],
    });
    await tx.qcRun.create({
      data: {
        id: runId,
        caseId,
        attempt: 1,
        prepFileId: prep.id,
        opposingFileId: opposing.id,
        startedAt,
        clearanceDoneAt: measuredAt,
        minClearanceMm: measured.min_clearance_mm,
        minPoint: measured.min_point,
        inputHash: measured.input_hash,
        heatmapFileId: heatmapId,
        warnings: measured.warnings,
        engineElapsedMs: measured.elapsed_ms,
      },
    });
    await tx.qcFinding.create({
      data: {
        id: findingId,
        caseId,
        qcRunId: runId,
        type: QcFindingType.CLEARANCE,
        measuredMm: measured.min_clearance_mm,
        thresholdMm: THRESHOLD_MM,
        location: { point: measured.min_point },
        severity: outcome.severity!,
        createdAt: flaggedAt,
      },
    });
    await tx.decision.create({
      data: {
        id: decisionId,
        ...base,
        finalMessage: finalMessage as unknown as Prisma.InputJsonObject,
        status: DecisionStatus.DECIDED,
        sentAt,
        tokenExpiresAt: new Date(
          sentAt.getTime() + MAGIC_LINK_TTL_HOURS * 60 * MINUTE,
        ),
        tokenConsumedAt: decidedAt,
        choice: DecisionChoice.PROCEED,
        decidedBy: DecidedBy.DENTIST,
        decidedAt,
        hash,
        createdAt: sentAt,
      },
    });
    await tx.caseEvent.createMany({
      data: events.map((e) => ({
        ...e,
        payload: e.payload as Prisma.InputJsonValue,
      })),
    });
  });
}
