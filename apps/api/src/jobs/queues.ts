/** Every pg-boss queue the API uses. Created by BossService on start-up. */
export const QUEUES = {
  qcClearance: 'qc.clearance',
  rxExtract: 'rx.extract',
  intake: 'intake.process',
  messageDraft: 'message.draft',
  sweep: 'ops.sweep',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

/** A clearance measurement for one QC run of a case. */
export interface QcJobData {
  caseId: string;
  qcRunId: string;
}

/** Rx extraction from a case's free-text notes. */
export interface RxJobData {
  caseId: string;
}

/** Processing of one intake submission. */
export interface IntakeJobData {
  submissionId: string;
}

/** Drafting the dentist message for one decision. */
export interface DraftJobData {
  decisionId: string;
}
