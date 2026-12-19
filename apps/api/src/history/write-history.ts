import { Prisma } from '../generated/prisma/client.js';
import type { PrismaService, TxClient } from '../prisma/prisma.service.js';
import {
  REFERENCE_DOCTORS,
  REFERENCE_IDS,
} from '../reference/reference-data.js';
import type { HistoryPlan } from './generate-history.js';

/** Rows per createMany call. */
const BATCH = 1000;

/** Prisma's 5 s default is too short for the whole history in one transaction. */
const TRANSACTION_LIMITS = { timeout: 60_000, maxWait: 10_000 } as const;

/** The reference dentists are seeded with the lab; the others are upserted here. */
const REFERENCE_DOCTOR_IDS = new Set<string>(
  REFERENCE_DOCTORS.map((d) => d.id),
);

/** A nullable JSON column's null as Prisma writes it. */
const json = <T>(v: T) => (v === null ? Prisma.DbNull : v);

async function inBatches<T>(
  rows: readonly T[],
  write: (batch: T[]) => Promise<unknown>,
): Promise<void> {
  for (let i = 0; i < rows.length; i += BATCH) {
    await write(rows.slice(i, i + BATCH));
  }
}

/**
 * Writes a generated history: the synthetic dentists, then every case row
 * in one transaction, in foreign-key order, with the times the plan gives
 * (none is left to a database default). Case data is cleared before it
 * runs (`resetCaseData`), so writing the same plan twice gives the same rows.
 */
export async function writeHistory(
  prisma: PrismaService,
  plan: HistoryPlan,
): Promise<{ cases: number; events: number }> {
  const labId = plan.cases[0]?.labId ?? REFERENCE_IDS.lab;
  for (const d of plan.doctors) {
    if (REFERENCE_DOCTOR_IDS.has(d.id)) continue;
    const data = {
      displayName: d.displayName,
      language: 'en',
      prefersCall: false,
    };
    await prisma.doctor.upsert({
      where: { id: d.id },
      update: data,
      create: { id: d.id, labId, ...data },
    });
  }

  await prisma.$transaction(async (tx: TxClient) => {
    await inBatches(plan.cases, (data) =>
      tx.case.createMany({
        data: data.map((c) => ({
          ...c,
          roi: c.roi as Prisma.InputJsonValue,
          rxStructured: c.rxStructured as Prisma.InputJsonValue,
        })),
      }),
    );
    await inBatches(plan.runs, (data) =>
      tx.qcRun.createMany({
        data: data.map((r) => ({
          ...r,
          minPoint: json(r.minPoint as Prisma.InputJsonValue | null),
          warnings: json(r.warnings as Prisma.InputJsonValue | null),
        })),
      }),
    );
    await inBatches(plan.findings, (data) =>
      tx.qcFinding.createMany({
        data: data.map((f) => ({
          ...f,
          location: json(f.location as Prisma.InputJsonValue | null),
          detail: json(f.detail as Prisma.InputJsonValue | null),
        })),
      }),
    );
    await inBatches(plan.decisions, (data) =>
      tx.decision.createMany({
        data: data.map((d) => ({
          ...d,
          aiDraft: json(d.aiDraft as Prisma.InputJsonValue | null),
          finalMessage: json(d.finalMessage as Prisma.InputJsonValue | null),
        })),
      }),
    );
    await inBatches(plan.events, (data) =>
      tx.caseEvent.createMany({
        data: data.map((e) => ({
          ...e,
          payload: e.payload as Prisma.InputJsonValue,
        })),
      }),
    );
    await inBatches(plan.remakes, (data) =>
      tx.remake.createMany({
        data: data.map((r) => ({
          ...r,
          suggestionBasis: r.suggestionBasis as Prisma.InputJsonValue,
        })),
      }),
    );
  }, TRANSACTION_LIMITS);

  return { cases: plan.cases.length, events: plan.events.length };
}
