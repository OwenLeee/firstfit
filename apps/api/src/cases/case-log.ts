import {
  computeDecisionHash,
  type DecisionHashInput,
} from '../decisions/decision-hash.js';
import type { CaseStatus } from '../generated/prisma/enums.js';
import { verifyChain, type StoredEvent } from './case-hash.js';

/** A sent decision as read back from the database. */
export interface SentDecision extends Omit<DecisionHashInput, 'sentAt'> {
  id: string;
  sentAt: Date;
  hash: string | null;
}

export interface LogCheck {
  valid: boolean;
  brokenAtSeq: number | null;
}

/**
 * Checks what the event log claims to record: the hash chain, the case's
 * current status against the last event, and each sent message against the
 * hash recorded when it was sent. `brokenAtSeq` is the first broken event for
 * the chain, the event that sent a decision whose message no longer matches,
 * or the last event when the status disagrees with it.
 */
export function verifyCaseLog(
  events: StoredEvent[],
  status: CaseStatus,
  sentDecisions: SentDecision[],
): LogCheck {
  const chain = verifyChain(events);
  if (!chain.valid) return chain;
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  const last = ordered.at(-1);
  // Every case is created with its first event.
  if (!last) return { valid: false, brokenAtSeq: null };

  const broken: number[] = [];
  for (const d of sentDecisions) {
    // The event that sent the decision records its hash; earlier events
    // (the move to review) name the decision without one.
    const sent = ordered.find(
      (e) =>
        decisionIdOf(e.payload) === d.id &&
        decisionHashOf(e.payload) !== undefined,
    );
    const recomputed = computeDecisionHash({
      ...d,
      sentAt: d.sentAt.toISOString(),
    });
    if (
      d.hash !== recomputed ||
      !sent ||
      decisionHashOf(sent.payload) !== d.hash
    ) {
      broken.push(sent?.seq ?? last.seq);
    }
  }
  if (last.toStatus !== status) broken.push(last.seq);

  return broken.length === 0
    ? { valid: true, brokenAtSeq: null }
    : { valid: false, brokenAtSeq: Math.min(...broken) };
}

function decisionIdOf(payload: unknown): unknown {
  return (payload as { decision_id?: unknown } | null)?.decision_id;
}

function decisionHashOf(payload: unknown): unknown {
  return (payload as { decision_hash?: unknown } | null)?.decision_hash;
}
