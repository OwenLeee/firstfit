import { Injectable } from '@nestjs/common';

export type RouteResult = 'auto' | 'review' | 'skipped';

/**
 * Sends a QC_FLAGGED case on to the dentist or to technician review. Called
 * after the flagging transition has committed; must be idempotent.
 */
export interface DecisionRouter {
  route(caseId: string): Promise<RouteResult>;
}

/** Injection token for the DecisionRouter. */
export const DECISION_ROUTER = Symbol('DecisionRouter');

/** Leaves flagged cases where they are (tests that stop at QC_FLAGGED). */
@Injectable()
export class NoopDecisionRouter implements DecisionRouter {
  route(): Promise<RouteResult> {
    return Promise.resolve('skipped');
  }
}
