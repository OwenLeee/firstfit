/** Every pg-boss queue the API uses. Created by BossService on start-up. */
export const QUEUES = {
  qcClearance: 'qc.clearance',
  rxExtract: 'rx.extract',
  intake: 'intake.process',
  // Its own name: it was made with the exclusive policy, which pg-boss cannot
  // add to an existing queue. Jobs left in the old `message.draft` queue are
  // never read; the sweep re-sends drafts still waiting.
  messageDraft: 'message.draft-single',
  sweep: 'ops.sweep',
} as const;

/**
 * Queues the API no longer uses that an existing database may still have.
 * Nothing works them; a case data reset clears their jobs with the rest.
 */
export const LEGACY_QUEUES: readonly string[] = ['message.draft'];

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
