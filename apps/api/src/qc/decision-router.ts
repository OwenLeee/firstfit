export type RouteResult = 'auto' | 'review' | 'skipped';

/**
 * Sends a QC_FLAGGED case on to the dentist or to technician review. Called
 * after the flagging transition has committed; must be idempotent.
 */
export interface DecisionRouter {
  route(caseId: string): Promise<RouteResult>;
  /**
   * Queues the draft of a decision under review; null when a job for it is
   * still queued or running. Call it after the write that asked for the draft
   * has committed.
   */
  sendDraftJob(decisionId: string): Promise<string | null>;
}

/** Injection token for the DecisionRouter. */
export const DECISION_ROUTER = Symbol('DecisionRouter');
