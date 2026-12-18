import type { Prisma } from '../generated/prisma/client.js';
import { RxExtractionStatus } from '../generated/prisma/enums.js';
import { config } from '../config.js';
import { isPermanentEngineError } from '../qc/engine-error.js';
import type { RxExtractResponse } from '../qc/engine.client.js';

/** The engine could not be reached on the job's last attempt. */
export const RX_UNAVAILABLE_DETAIL = 'extraction service unavailable';
/** The engine refused the request (a 4xx, e.g. notes that are too long). */
export const RX_UNREADABLE_DETAIL =
  'prescription notes could not be read automatically';

/**
 * Stands in for the engine's response when the Rx job gives up: nothing
 * resolved, one material issue saying why, so the case goes to a technician
 * unless its clearance fails every material.
 */
export function standInResponse(err: unknown): RxExtractResponse {
  const detail = isPermanentEngineError(err)
    ? RX_UNREADABLE_DETAIL
    : RX_UNAVAILABLE_DETAIL;
  const none = {
    value: null,
    source: 'none',
    evidence_span: null,
    confidence: null,
  } as const;
  return {
    status: 'failed',
    mode: config.aiMode,
    model: null,
    llm_output: null,
    dropped_fields: [],
    merge: {
      material: none,
      shade: none,
      fdi: none,
      resolved_material: null,
      candidate_materials: [],
      issues: [
        {
          type: 'rx_low_confidence',
          field: 'material',
          detail,
        },
      ],
    },
    latency_ms: 0,
    input_tokens: null,
    output_tokens: null,
    attempts: 0,
    error: detail,
    // Only the engine reads material terms in the notes.
    material_mentions: [],
  };
}

/**
 * Whether a stored extraction is the stand-in for an unreachable engine and
 * no technician has confirmed it, so the next QC run should ask the engine
 * again. The stand-in for a refused request stays: the same notes would be
 * refused again. So does a `failed` response the engine itself returned.
 */
export function isReplaceableStandIn(rx: {
  status: RxExtractionStatus;
  response: Prisma.JsonValue;
  confirmedBy: string | null;
}): boolean {
  return (
    rx.status === RxExtractionStatus.FAILED &&
    rx.confirmedBy === null &&
    (rx.response as Partial<RxExtractResponse> | null)?.error ===
      RX_UNAVAILABLE_DETAIL
  );
}
