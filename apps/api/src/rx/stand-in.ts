import type { Prisma } from '../generated/prisma/client.js';
import { RxExtractionStatus } from '../generated/prisma/enums.js';
import { config } from '../config.js';
import type { RxExtractResponse } from '../qc/engine.client.js';

export const RX_UNAVAILABLE_DETAIL = 'extraction service unavailable';

/**
 * Stands in for the engine's response when the engine could not be reached
 * (or refused the request) on the job's last attempt: nothing resolved, one
 * material issue, so the case goes to a technician unless its clearance fails
 * every material.
 */
export function unavailableResponse(): RxExtractResponse {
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
          detail: RX_UNAVAILABLE_DETAIL,
        },
      ],
    },
    latency_ms: 0,
    input_tokens: null,
    output_tokens: null,
    attempts: 0,
    error: RX_UNAVAILABLE_DETAIL,
  };
}

/**
 * Whether a stored extraction is the stand-in above and no technician has
 * confirmed it, so the next QC run should ask the engine again. A `failed`
 * response the engine itself returned is a real result and stays.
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
