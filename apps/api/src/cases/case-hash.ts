import { createHash } from 'node:crypto';
import type { CaseStatus } from '../generated/prisma/enums.js';

export const GENESIS_HASH = '0'.repeat(64);

/** The exact fields covered by an event's hash. */
export interface EventHashInput {
  caseId: string;
  seq: number;
  fromStatus: CaseStatus | null;
  toStatus: CaseStatus;
  actor: string;
  payload: unknown;
  /** ISO-8601 string of the persisted createdAt. */
  createdAt: string;
  prevHash: string;
}

/** An event as read back from the database. */
export interface StoredEvent extends Omit<EventHashInput, 'createdAt'> {
  createdAt: Date;
  hash: string;
}

/** JSON with object keys sorted recursively and no whitespace. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const obj = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(obj)
        .sort()
        .map((k) => [k, sortKeys(obj[k])]),
    );
  }
  return value;
}

export function computeEventHash(e: EventHashInput): string {
  const input: EventHashInput = {
    caseId: e.caseId,
    seq: e.seq,
    fromStatus: e.fromStatus,
    toStatus: e.toStatus,
    actor: e.actor,
    payload: e.payload,
    createdAt: e.createdAt,
    prevHash: e.prevHash,
  };
  return createHash('sha256').update(canonicalJson(input)).digest('hex');
}

/**
 * Recomputes every hash from the stored fields and checks the prevHash links.
 * `brokenAtSeq` is the first seq whose hash, link or position is wrong.
 */
export function verifyChain(events: StoredEvent[]): {
  valid: boolean;
  brokenAtSeq: number | null;
} {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  let prevHash = GENESIS_HASH;
  for (const [i, e] of ordered.entries()) {
    const recomputed = computeEventHash({
      ...e,
      createdAt: e.createdAt.toISOString(),
    });
    if (e.seq !== i + 1 || e.prevHash !== prevHash || e.hash !== recomputed) {
      return { valid: false, brokenAtSeq: e.seq };
    }
    prevHash = e.hash;
  }
  return { valid: true, brokenAtSeq: null };
}
