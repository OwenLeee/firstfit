import type { Prisma } from '../generated/prisma/client.js';
import { DecisionStatus } from '../generated/prisma/enums.js';
import type { TxClient } from '../prisma/prisma.service.js';

/**
 * Puts a decision back to DRAFTING for a new draft: clears the last draft
 * error and restarts the staleness clock the sweep reads. `guard` narrows
 * which decision may be moved; returns how many were (0 or 1). Send the
 * draft job after the write has committed.
 */
export async function markRedrafting(
  db: Pick<TxClient, 'decision'>,
  decisionId: string,
  guard: Prisma.DecisionWhereInput = {},
): Promise<number> {
  const { count } = await db.decision.updateMany({
    where: { ...guard, id: decisionId },
    data: {
      status: DecisionStatus.DRAFTING,
      draftError: null,
      draftRequestedAt: new Date(),
    },
  });
  return count;
}
