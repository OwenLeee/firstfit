import { createHash } from 'node:crypto';
import { canonicalJson } from '../cases/case-hash.js';

/** The fields of a sent decision request covered by its hash. */
export interface DecisionHashInput {
  caseId: string;
  qcRunId: string;
  approvalMode: string;
  policyId: string | null;
  templateId: string | null;
  templateVersion: number | null;
  language: string;
  findingIds: string[];
  finalMessage: unknown;
  /** ISO-8601 string of when the request was sent (the decision's sentAt). */
  sentAt: string;
}

/** sha256 hex of the canonical JSON of exactly what the dentist was sent. */
export function computeDecisionHash(d: DecisionHashInput): string {
  const input: DecisionHashInput = {
    caseId: d.caseId,
    qcRunId: d.qcRunId,
    approvalMode: d.approvalMode,
    policyId: d.policyId,
    templateId: d.templateId,
    templateVersion: d.templateVersion,
    language: d.language,
    findingIds: d.findingIds,
    finalMessage: d.finalMessage,
    sentAt: d.sentAt,
  };
  return createHash('sha256').update(canonicalJson(input)).digest('hex');
}
