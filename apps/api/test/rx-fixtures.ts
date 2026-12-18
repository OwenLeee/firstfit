import type { components } from '@firstfit/contracts/engine';
import { CaseTransitionsService } from '../src/cases/case-transitions.service.js';
import {
  CaseFileKind,
  CaseStatus,
  type Material,
  FieldSource,
} from '../src/generated/prisma/enums.js';
import type { BossService } from '../src/jobs/boss.service.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { REFERENCE_IDS } from '../src/reference/reference-data.js';
import type { DecisionRouter } from '../src/qc/decision-router.js';
import type { EngineClient } from '../src/qc/engine.client.js';
import { QcDecider } from '../src/qc/qc-decider.service.js';
import { QcQueue } from '../src/qc/qc.queue.js';
import { QcWorker } from '../src/qc/qc.worker.js';
import { RxWorker } from '../src/rx/rx.worker.js';

type ClearanceResponse = components['schemas']['ClearanceResponse'];
type RxExtractResponse = components['schemas']['RxExtractResponse'];

export const ROI = {
  center: [12, 0, 0] as [number, number, number],
  radius_mm: 4.2,
};

export const STORYLINE_NOTES = '#36 FCZ, A2, keep occl light pls';

export function clearanceResponse(minMm: number): ClearanceResponse {
  return {
    input_hash: 'a'.repeat(64),
    min_clearance_mm: minMm,
    min_point: [12, 0.5, 8],
    roi_vertex_count: 321,
    heatmap_key: `qc/${'a'.repeat(64)}.glb`,
    elapsed_ms: 42,
    cached: false,
    warnings: [],
  };
}

const none = {
  value: null,
  source: 'none',
  evidence_span: null,
  confidence: null,
} as const;

/** The engine's mock response for STORYLINE_NOTES: zirconia read from "FCZ". */
export function storylineRx(): RxExtractResponse {
  return {
    status: 'done',
    mode: 'mock',
    model: 'mock',
    llm_output: {
      units: [
        {
          fdi: { value: '36', evidence_span: '#36', confidence: 0.9 },
          restoration_type: {
            value: 'crown',
            evidence_span: 'FCZ',
            confidence: 0.9,
          },
          material: {
            value: 'zirconia',
            evidence_span: 'FCZ',
            confidence: 0.9,
          },
          shade: { value: 'A2', evidence_span: 'A2', confidence: 0.9 },
        },
      ],
    },
    dropped_fields: [],
    merge: {
      material: {
        value: 'zirconia',
        source: 'llm',
        evidence_span: 'FCZ',
        confidence: 0.9,
      },
      shade: {
        value: 'A2',
        source: 'llm',
        evidence_span: 'A2',
        confidence: 0.9,
      },
      fdi: {
        value: '36',
        source: 'llm',
        evidence_span: '#36',
        confidence: 0.9,
      },
      resolved_material: 'zirconia',
      candidate_materials: ['zirconia'],
      issues: [],
    },
    latency_ms: 0,
    input_tokens: null,
    output_tokens: null,
    attempts: 1,
    error: null,
    material_mentions: [
      { material: 'zirconia', text: 'FCZ', start: 4, end: 7 },
    ],
  };
}

/** The storyline Rx with the shade in neither the form nor the notes. */
export function noShadeRx(): RxExtractResponse {
  const rx = storylineRx();
  rx.merge.shade = none;
  rx.merge.issues = [
    { type: 'rx_missing', field: 'shade', detail: 'shade not found' },
  ];
  return rx;
}

/** The storyline Rx with the tooth read from the notes, but not clearly. */
export function lowToothRx(): RxExtractResponse {
  const rx = storylineRx();
  rx.merge.fdi = { ...rx.merge.fdi, confidence: 0.5 };
  rx.merge.issues = [
    {
      type: 'rx_low_confidence',
      field: 'fdi',
      detail: "fdi '36' read from notes with confidence 0.50",
    },
  ];
  return rx;
}

/** The storyline Rx with the shade read from the notes, but not clearly. */
export function lowShadeRx(): RxExtractResponse {
  const rx = storylineRx();
  rx.merge.shade = { ...rx.merge.shade, confidence: 0.5 };
  rx.merge.issues = [
    {
      type: 'rx_low_confidence',
      field: 'shade',
      detail: "shade 'A2' read from notes with confidence 0.50",
    },
  ];
  return rx;
}

/** The storyline Rx naming tooth 46 while the case (and its scan) is tooth 36. */
export function otherToothRx(): RxExtractResponse {
  const rx = storylineRx();
  rx.merge.issues = [
    {
      type: 'rx_conflict',
      field: 'fdi',
      detail: 'Rx tooth 46 differs from case tooth 36',
    },
  ];
  return rx;
}

export const CONFLICT_DETAIL =
  "structured material 'zirconia' differs from notes 'lithium_disilicate'";

/** The engine's mock response for structured zirconia vs "emax" in the notes. */
export function conflictRx(): RxExtractResponse {
  return {
    status: 'done',
    mode: 'mock',
    model: 'mock',
    llm_output: null,
    dropped_fields: [],
    merge: {
      material: none,
      shade: {
        value: 'A2',
        source: 'llm',
        evidence_span: 'A2',
        confidence: 0.9,
      },
      fdi: {
        value: '36',
        source: 'llm',
        evidence_span: '#36',
        confidence: 0.9,
      },
      resolved_material: null,
      candidate_materials: ['zirconia', 'lithium_disilicate'],
      issues: [
        { type: 'rx_conflict', field: 'material', detail: CONFLICT_DETAIL },
      ],
    },
    latency_ms: 12,
    input_tokens: null,
    output_tokens: null,
    attempts: 1,
    error: null,
    material_mentions: [
      { material: 'lithium_disilicate', text: 'emax', start: 4, end: 8 },
    ],
  };
}

/** The material conflict with the shade in neither the form nor the notes. */
export function conflictNoShadeRx(): RxExtractResponse {
  const rx = conflictRx();
  rx.merge.shade = none;
  rx.merge.issues = [
    ...rx.merge.issues,
    { type: 'rx_missing', field: 'shade', detail: 'shade not found' },
  ];
  return rx;
}

export type Harness = {
  transitions: CaseTransitionsService;
  send: ReturnType<typeof vi.fn>;
  clearance: ReturnType<typeof vi.fn>;
  rxExtract: ReturnType<typeof vi.fn>;
  route: ReturnType<typeof vi.fn>;
  queue: QcQueue;
  decider: QcDecider;
  qcWorker: QcWorker;
  rxWorker: RxWorker;
};

/**
 * Real services on the test database with a stubbed engine and router. Jobs
 * are captured by `send`, not run: each test calls the handlers itself.
 */
export function harness(prisma: PrismaService): Harness {
  const transitions = new CaseTransitionsService(prisma);
  const send = vi.fn().mockResolvedValue('job-id');
  const clearance = vi.fn();
  const rxExtract = vi.fn();
  const route = vi.fn().mockResolvedValue('review');
  const boss = { send } as unknown as BossService;
  const engine = { clearance, rxExtract } as unknown as EngineClient;
  const router: DecisionRouter = { route, sendDraftJob: vi.fn() };
  const queue = new QcQueue(prisma, transitions, boss);
  const decider = new QcDecider(transitions, router);
  const qcWorker = new QcWorker(prisma, engine, decider, boss, transitions);
  const rxWorker = new RxWorker(prisma, engine, decider, boss, transitions);
  return {
    transitions,
    send,
    clearance,
    rxExtract,
    route,
    queue,
    decider,
    qcWorker,
    rxWorker,
  };
}

/**
 * A case created through createCase with both arches attached, then started
 * through QcQueue.start (as intake will). `material` makes it a
 * technician-set material, which needs no Rx extraction.
 */
export async function startedCase(
  prisma: PrismaService,
  h: Harness,
  opts: {
    rxStructured?: Record<string, unknown>;
    rxNotes?: string;
    material?: Material;
  } = {},
): Promise<{ id: string; qcRunId: string }> {
  const c = await h.transitions.createCase({
    labId: REFERENCE_IDS.lab,
    doctorId: REFERENCE_IDS.doctorLee,
    rxStructured: opts.rxStructured ?? {},
    rxNotes: opts.rxNotes ?? STORYLINE_NOTES,
    scanSubmittedAt: new Date(),
    toothFdi: 36,
    roi: ROI,
    actor: 'tech',
  });
  if (opts.material) {
    await prisma.case.update({
      where: { id: c.id },
      data: { material: opts.material, materialSource: FieldSource.TECHNICIAN },
    });
  }
  await prisma.caseFile.createMany({
    data: [
      {
        caseId: c.id,
        kind: CaseFileKind.PREP_ARCH,
        storageKey: `cases/${c.id}/prep.stl`,
        sha256: '1'.repeat(64),
      },
      {
        caseId: c.id,
        kind: CaseFileKind.OPPOSING_ARCH,
        storageKey: `cases/${c.id}/opposing.stl`,
        sha256: '2'.repeat(64),
      },
    ],
  });
  const { qcRunId } = await h.queue.start(c.id);
  return { id: c.id, qcRunId };
}

/** Flagged -> awaiting decision -> on hold, so a rescan may start QC again. */
export async function putOnHold(h: Harness, id: string): Promise<void> {
  await h.transitions.transition(
    id,
    CaseStatus.AWAITING_DECISION,
    'system',
    {},
  );
  await h.transitions.transition(id, CaseStatus.ON_HOLD, 'dentist', {});
}

const RESULT_STATUSES: CaseStatus[] = [
  CaseStatus.QC_PASSED,
  CaseStatus.QC_FLAGGED,
  CaseStatus.RX_REVIEW,
];

/** Events that record a QC result (QC_RUNNING -> passed | flagged | Rx review). */
export async function resultEvents(prisma: PrismaService, caseId: string) {
  return prisma.caseEvent.findMany({
    where: {
      caseId,
      fromStatus: CaseStatus.QC_RUNNING,
      toStatus: { in: RESULT_STATUSES },
    },
  });
}
