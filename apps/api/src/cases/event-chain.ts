import { createHash } from 'node:crypto';
import type { CaseEvent } from '../generated/prisma/client.js';
import { CaseStatus } from '../generated/prisma/enums.js';
import { computeEventHash, GENESIS_HASH } from './case-hash.js';
import { canTransition } from './case-state.js';

/** One status change of a chain built ahead of time, at a given time. */
export type ChainStep = {
  from: CaseStatus | null;
  to: CaseStatus;
  actor: string;
  payload: Record<string, unknown>;
  at: Date;
};

/** A CaseEvent row ready to insert, id included. */
export type EventRow = Omit<CaseEvent, 'id'> & { id: string };

/**
 * A case's hash-chained events for status changes that happened in the past.
 * `appendEvent` stamps each event with the time it is written, so history
 * written now needs its own times; both hash with `computeEventHash`, so
 * `verifyChain` reads the two alike. The first step must create the case
 * (`null -> RECEIVED`), each later step must start where the previous one
 * ended and be an allowed transition, and time may not go backwards. Event
 * ids are derived from the case id and seq, so the same input gives the
 * same rows.
 */
export function buildEventChain(
  caseId: string,
  steps: readonly ChainStep[],
): EventRow[] {
  const rows: EventRow[] = [];
  let prevHash = GENESIS_HASH;
  for (const [i, s] of steps.entries()) {
    const seq = i + 1;
    const prev = steps[i - 1];
    if (i === 0) {
      if (s.from !== null || s.to !== CaseStatus.RECEIVED) {
        throw new Error(
          `event 1 must create the case (null -> RECEIVED), not ${s.from} -> ${s.to}`,
        );
      }
    } else {
      if (s.from !== prev.to) {
        throw new Error(
          `event ${seq} starts at ${s.from} but does not follow ${prev.to}`,
        );
      }
      if (s.from === null || !canTransition(s.from, s.to)) {
        throw new Error(`event ${seq}: ${s.from} -> ${s.to} is not allowed`);
      }
      if (s.at.getTime() < prev.at.getTime()) {
        throw new Error(`event ${seq}: time goes backwards`);
      }
    }
    const createdAt = new Date(s.at.getTime());
    const hash = computeEventHash({
      caseId,
      seq,
      fromStatus: s.from,
      toStatus: s.to,
      actor: s.actor,
      payload: s.payload,
      createdAt: createdAt.toISOString(),
      prevHash,
    });
    rows.push({
      id: eventId(caseId, seq),
      caseId,
      seq,
      fromStatus: s.from,
      toStatus: s.to,
      actor: s.actor,
      payload: s.payload as EventRow['payload'],
      prevHash,
      hash,
      createdAt,
    });
    prevHash = hash;
  }
  return rows;
}

/** A v4-shaped uuid from sha256(caseId:seq). */
function eventId(caseId: string, seq: number): string {
  const b = createHash('sha256').update(`${caseId}:${seq}`).digest();
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.subarray(0, 16).toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
