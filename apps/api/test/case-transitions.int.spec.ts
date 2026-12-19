import { HttpStatus, UnprocessableEntityException } from '@nestjs/common';
import {
  CaseFileKind,
  CaseStatus,
  FieldSource,
  GuaranteeStatus,
  Material,
} from '../src/generated/prisma/enums.js';
import { verifyChain, GENESIS_HASH } from '../src/cases/case-hash.js';
import {
  CaseTransitionsService,
  IllegalTransitionError,
} from '../src/cases/case-transitions.service.js';
import {
  REFERENCE_IDS,
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import type { DecisionRouter } from '../src/qc/decision-router.js';
import { QcDecider } from '../src/qc/qc-decider.service.js';

/** Leaves flagged cases where they are (these tests stop at QC_FLAGGED). */
const noRouter: DecisionRouter = {
  route: () => Promise.resolve('skipped'),
  sendDraftJob: () => Promise.resolve(null),
};

const ROI = {
  center: [1.5, -2.25, 10] as [number, number, number],
  radius_mm: 6,
};

describe('CaseTransitionsService (integration)', () => {
  let prisma: PrismaService;
  let service: CaseTransitionsService;

  beforeAll(() => {
    prisma = new PrismaService();
    service = new CaseTransitionsService(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetCaseData(prisma);
    await seedReferenceData(prisma);
  });

  const events = (caseId: string) =>
    prisma.caseEvent.findMany({ where: { caseId }, orderBy: { seq: 'asc' } });

  it('creates genesis event', async () => {
    const c = await service.createCase({
      labId: REFERENCE_IDS.lab,
      doctorId: REFERENCE_IDS.doctorLee,
      rxStructured: {},
      rxNotes: '',
      scanSubmittedAt: new Date(),
      toothFdi: 36,
      roi: ROI,
      actor: 'tech',
    });

    expect(c.status).toBe(CaseStatus.RECEIVED);
    expect(c.roi).toEqual(ROI);
    const log = await events(c.id);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      seq: 1,
      fromStatus: null,
      toStatus: CaseStatus.RECEIVED,
      actor: 'tech',
      prevHash: GENESIS_HASH,
    });
    expect(verifyChain(log)).toEqual({ valid: true, brokenAtSeq: null });
  });

  it('applies a legal transition: event appended, status updated, chain valid', async () => {
    const c = await service.createCase({
      labId: REFERENCE_IDS.lab,
      doctorId: REFERENCE_IDS.doctorLee,
      rxStructured: {},
      rxNotes: '',
      scanSubmittedAt: new Date(),
      toothFdi: 36,
      roi: ROI,
      actor: 'tech',
    });

    const ev = await service.transition(c.id, CaseStatus.QC_RUNNING, 'system', {
      job: 'j1',
    });

    expect(ev).toMatchObject({
      seq: 2,
      fromStatus: 'RECEIVED',
      toStatus: 'QC_RUNNING',
    });
    const stored = await prisma.case.findUniqueOrThrow({ where: { id: c.id } });
    expect(stored.status).toBe(CaseStatus.QC_RUNNING);
    const log = await events(c.id);
    expect(log[1].prevHash).toBe(log[0].hash);
    expect(verifyChain(log)).toEqual({ valid: true, brokenAtSeq: null });
  });

  it('rejects illegal transition with IllegalTransitionError and writes no event', async () => {
    const c = await service.createCase({
      labId: REFERENCE_IDS.lab,
      doctorId: REFERENCE_IDS.doctorLee,
      rxStructured: {},
      rxNotes: '',
      scanSubmittedAt: new Date(),
      toothFdi: 36,
      roi: ROI,
      actor: 'tech',
    });

    const err = await service
      .transition(c.id, CaseStatus.SHIPPED, 'tech', {})
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(IllegalTransitionError);
    expect((err as IllegalTransitionError).getStatus()).toBe(
      HttpStatus.CONFLICT,
    );
    expect(await events(c.id)).toHaveLength(1);
    const stored = await prisma.case.findUniqueOrThrow({ where: { id: c.id } });
    expect(stored.status).toBe(CaseStatus.RECEIVED);
  });

  it('20 concurrent appends all commit and chain verifies', async () => {
    const c = await service.createCase({
      labId: REFERENCE_IDS.lab,
      doctorId: REFERENCE_IDS.doctorLee,
      rxStructured: {},
      rxNotes: '',
      scanSubmittedAt: new Date(),
      toothFdi: 36,
      roi: ROI,
      actor: 'tech',
    });
    const s = c.status;

    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) =>
        prisma.$transaction(
          (tx) =>
            service
              .lockCase(tx, c.id)
              .then(() => service.appendEvent(tx, c.id, s, s, 'worker', { i })),
          { timeout: 20_000, maxWait: 20_000 },
        ),
      ),
    );

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(20);
    const log = await events(c.id);
    expect(log.map((e) => e.seq)).toEqual(
      Array.from({ length: 21 }, (_, i) => i + 1),
    );
    expect(verifyChain(log)).toEqual({ valid: true, brokenAtSeq: null });
  });

  it('apply() failure rolls back event and status', async () => {
    const c = await service.createCase({
      labId: REFERENCE_IDS.lab,
      doctorId: REFERENCE_IDS.doctorLee,
      rxStructured: {},
      rxNotes: '',
      scanSubmittedAt: new Date(),
      toothFdi: 36,
      roi: ROI,
      actor: 'tech',
    });

    await expect(
      service.transition(
        c.id,
        CaseStatus.QC_RUNNING,
        'system',
        {},
        async (tx) => {
          await tx.case.update({
            where: { id: c.id },
            data: { qcError: 'side effect' },
          });
          throw new Error('apply failed');
        },
      ),
    ).rejects.toThrow('apply failed');

    expect(await events(c.id)).toHaveLength(1);
    const stored = await prisma.case.findUniqueOrThrow({ where: { id: c.id } });
    expect(stored.status).toBe(CaseStatus.RECEIVED);
    expect(stored.qcError).toBeNull();
  });
  const newCase = () =>
    service.createCase({
      labId: REFERENCE_IDS.lab,
      doctorId: REFERENCE_IDS.doctorLee,
      rxStructured: {},
      rxNotes: '',
      scanSubmittedAt: new Date(),
      toothFdi: 36,
      roi: ROI,
      actor: 'tech',
    });

  it('transitionWith returning null writes no event', async () => {
    const c = await newCase();
    const seen: CaseStatus[] = [];

    const ev = await service.transitionWith(
      c.id,
      'system',
      async (_tx, current) => {
        seen.push(current.status);
        return null;
      },
    );

    expect(ev).toBeNull();
    expect(seen).toEqual([CaseStatus.RECEIVED]);
    expect(await events(c.id)).toHaveLength(1);
  });

  it('transitionWith rejects an illegal target', async () => {
    const c = await newCase();
    const apply = vi.fn();

    await expect(
      service.transitionWith(c.id, 'tech', async () => ({
        to: CaseStatus.SHIPPED,
        payload: {},
        apply,
      })),
    ).rejects.toBeInstanceOf(IllegalTransitionError);

    expect(apply).not.toHaveBeenCalled();
    expect(await events(c.id)).toHaveLength(1);
  });

  it("transitionWith passes a plan's HttpException through", async () => {
    const c = await newCase();
    const thrown = new UnprocessableEntityException('not ready');

    const err = await service
      .transitionWith(c.id, 'tech', async () => {
        throw thrown;
      })
      .catch((e: unknown) => e);

    expect(err).toBe(thrown);
    expect(await events(c.id)).toHaveLength(1);
  });

  it('transitionWith appends, updates status and applies with the planned payload', async () => {
    const c = await newCase();

    const ev = await service.transitionWith(c.id, 'system', async () => ({
      to: CaseStatus.QC_RUNNING,
      payload: { reason: 'x' },
      apply: async (tx) => {
        await tx.case.update({ where: { id: c.id }, data: { qcError: 'y' } });
      },
    }));

    expect(ev).toMatchObject({ seq: 2, payload: { reason: 'x' } });
    const stored = await prisma.case.findUniqueOrThrow({ where: { id: c.id } });
    expect(stored).toMatchObject({
      status: CaseStatus.QC_RUNNING,
      qcError: 'y',
    });
    expect(verifyChain(await events(c.id)).valid).toBe(true);
  });

  describe('a chained step', () => {
    /** RECEIVED -> QC_RUNNING, ready for a chained QC_PASSED -> READY_FOR_DESIGN. */
    const passedCase = async () => {
      const c = await newCase();
      await service.transition(c.id, CaseStatus.QC_RUNNING, 'system', {});
      await service.transition(c.id, CaseStatus.QC_PASSED, 'system', {});
      return c;
    };

    it('a chained step writes two linked events and publishes the final status once', async () => {
      const publish = vi.fn();
      const live = new CaseTransitionsService(prisma, {
        publish,
      } as unknown as ConstructorParameters<typeof CaseTransitionsService>[1]);
      const c = await passedCase();

      const ev = await live.transitionWith(c.id, 'J. Park', async () => ({
        to: CaseStatus.READY_FOR_DESIGN,
        payload: { kind: 'released_to_design' },
        next: { to: CaseStatus.SHIPPED, payload: { kind: 'shipped' } },
      }));

      const log = await events(c.id);
      expect(log.slice(-2)).toMatchObject([
        {
          seq: 4,
          fromStatus: CaseStatus.QC_PASSED,
          toStatus: CaseStatus.READY_FOR_DESIGN,
          actor: 'J. Park',
          payload: { kind: 'released_to_design' },
        },
        {
          seq: 5,
          fromStatus: CaseStatus.READY_FOR_DESIGN,
          toStatus: CaseStatus.SHIPPED,
          actor: 'J. Park',
          payload: { kind: 'shipped' },
          prevHash: log[3]!.hash,
        },
      ]);
      expect(ev).toMatchObject({ seq: 5, toStatus: CaseStatus.SHIPPED });
      expect(verifyChain(log)).toEqual({ valid: true, brokenAtSeq: null });
      const stored = await prisma.case.findUniqueOrThrow({
        where: { id: c.id },
      });
      expect(stored.status).toBe(CaseStatus.SHIPPED);
      expect(publish).toHaveBeenCalledTimes(1);
      expect(publish).toHaveBeenCalledWith({
        type: 'case.updated',
        caseId: c.id,
        status: CaseStatus.SHIPPED,
      });
    });

    it('an illegal chained step writes nothing', async () => {
      const c = await passedCase();
      const apply = vi.fn();

      await expect(
        service.transitionWith(c.id, 'tech', async () => ({
          to: CaseStatus.READY_FOR_DESIGN,
          payload: {},
          next: { to: CaseStatus.REMAKE_REVIEW, payload: {} },
          apply,
        })),
      ).rejects.toBeInstanceOf(IllegalTransitionError);

      expect(apply).not.toHaveBeenCalled();
      expect(await events(c.id)).toHaveLength(3);
      const stored = await prisma.case.findUniqueOrThrow({
        where: { id: c.id },
      });
      expect(stored.status).toBe(CaseStatus.QC_PASSED);
    });

    it('apply throwing after a chained step rolls back both events', async () => {
      const c = await passedCase();

      await expect(
        service.transitionWith(c.id, 'tech', async () => ({
          to: CaseStatus.READY_FOR_DESIGN,
          payload: {},
          next: { to: CaseStatus.SHIPPED, payload: {} },
          apply: async (tx) => {
            await tx.case.update({
              where: { id: c.id },
              data: { shippedAt: new Date() },
            });
            throw new Error('apply failed');
          },
        })),
      ).rejects.toThrow('apply failed');

      expect(await events(c.id)).toHaveLength(3);
      const stored = await prisma.case.findUniqueOrThrow({
        where: { id: c.id },
      });
      expect(stored.status).toBe(CaseStatus.QC_PASSED);
      expect(stored.shippedAt).toBeNull();
    });
  });

  describe('an Rx confirm on a passed case', () => {
    /** A QC_PASSED case with the given guarantee, written directly. */
    async function passedCase(guaranteeStatus: GuaranteeStatus) {
      const c = await newCase();
      await prisma.case.update({
        where: { id: c.id },
        data: { status: CaseStatus.QC_PASSED, guaranteeStatus },
      });
      return c;
    }
    const sameStatus = async () => ({
      to: CaseStatus.QC_PASSED,
      payload: { kind: 'rx_confirmed' },
    });

    it('records QC_PASSED -> QC_PASSED while the guarantee is PENDING_RX', async () => {
      const c = await passedCase(GuaranteeStatus.PENDING_RX);

      const ev = await service.transitionWith(c.id, 'J. Park', sameStatus, {
        allowRxConfirm: true,
      });

      expect(ev).toMatchObject({
        seq: 2,
        fromStatus: CaseStatus.QC_PASSED,
        toStatus: CaseStatus.QC_PASSED,
        actor: 'J. Park',
        payload: { kind: 'rx_confirmed' },
      });
      expect(
        (await prisma.case.findUniqueOrThrow({ where: { id: c.id } })).status,
      ).toBe(CaseStatus.QC_PASSED);
      expect(verifyChain(await events(c.id))).toEqual({
        valid: true,
        brokenAtSeq: null,
      });
    });

    it('refuses a chained step after an in-place confirm and writes nothing', async () => {
      const c = await passedCase(GuaranteeStatus.PENDING_RX);
      const apply = vi.fn();

      await expect(
        service.transitionWith(
          c.id,
          'J. Park',
          async () => ({
            to: CaseStatus.QC_PASSED,
            payload: { kind: 'rx_confirmed' },
            next: { to: CaseStatus.READY_FOR_DESIGN, payload: {} },
            apply,
          }),
          { allowRxConfirm: true },
        ),
      ).rejects.toThrow('An in-place Rx confirm has no chained step');

      expect(apply).not.toHaveBeenCalled();
      expect(await events(c.id)).toHaveLength(1);
      expect(
        (await prisma.case.findUniqueOrThrow({ where: { id: c.id } })).status,
      ).toBe(CaseStatus.QC_PASSED);
    });

    it('rejects the same move without the option', async () => {
      const c = await passedCase(GuaranteeStatus.PENDING_RX);

      await expect(
        service.transitionWith(c.id, 'J. Park', sameStatus),
      ).rejects.toBeInstanceOf(IllegalTransitionError);

      expect(await events(c.id)).toHaveLength(1);
    });

    it.each([GuaranteeStatus.ELIGIBLE, GuaranteeStatus.NOT_APPLICABLE])(
      'rejects it when the guarantee is %s',
      async (guarantee) => {
        const c = await passedCase(guarantee);

        await expect(
          service.transitionWith(c.id, 'J. Park', sameStatus, {
            allowRxConfirm: true,
          }),
        ).rejects.toBeInstanceOf(IllegalTransitionError);

        expect(await events(c.id)).toHaveLength(1);
      },
    );

    it('still rejects every other same-status move', async () => {
      const c = await newCase();
      await prisma.case.update({
        where: { id: c.id },
        data: { guaranteeStatus: GuaranteeStatus.PENDING_RX },
      });

      await expect(
        service.transitionWith(
          c.id,
          'tech',
          async () => ({ to: CaseStatus.RECEIVED, payload: {} }),
          { allowRxConfirm: true },
        ),
      ).rejects.toBeInstanceOf(IllegalTransitionError);
      await expect(
        service.transition(c.id, CaseStatus.RECEIVED, 'tech', {}),
      ).rejects.toBeInstanceOf(IllegalTransitionError);

      expect(await events(c.id)).toHaveLength(1);
    });
  });

  describe('an Rx confirm on a case waiting for the dentist', () => {
    /** A case in `status`, written directly, with timestamps to watch. */
    async function caseIn(status: CaseStatus) {
      const c = await newCase();
      await prisma.case.update({
        where: { id: c.id },
        data: {
          status,
          qcDoneAt: new Date('2026-12-01T10:00:00Z'),
          notifiedAt: new Date('2026-12-01T11:00:00Z'),
        },
      });
      return prisma.case.findUniqueOrThrow({ where: { id: c.id } });
    }
    const confirmIn = (status: CaseStatus) => async () => ({
      to: status,
      payload: { kind: 'rx_confirmed', material: Material.ZIRCONIA },
    });

    it.each([
      CaseStatus.PENDING_REVIEW,
      CaseStatus.AWAITING_DECISION,
      CaseStatus.ON_HOLD,
      CaseStatus.READY_FOR_DESIGN,
      CaseStatus.FOLLOW_UP,
    ])('records %s -> itself and changes nothing else', async (status) => {
      const before = await caseIn(status);

      const ev = await service.transitionWith(
        before.id,
        'J. Park',
        confirmIn(status),
        { allowRxConfirm: true },
      );

      expect(ev).toMatchObject({
        seq: 2,
        fromStatus: status,
        toStatus: status,
        payload: { kind: 'rx_confirmed' },
      });
      expect(
        await prisma.case.findUniqueOrThrow({ where: { id: before.id } }),
      ).toEqual(before);
      expect(verifyChain(await events(before.id))).toEqual({
        valid: true,
        brokenAtSeq: null,
      });
    });

    it.each([
      CaseStatus.PENDING_REVIEW,
      CaseStatus.AWAITING_DECISION,
      CaseStatus.ON_HOLD,
      CaseStatus.READY_FOR_DESIGN,
      CaseStatus.FOLLOW_UP,
    ])('rejects %s -> itself without the option', async (status) => {
      const c = await caseIn(status);

      await expect(
        service.transitionWith(c.id, 'J. Park', confirmIn(status)),
      ).rejects.toBeInstanceOf(IllegalTransitionError);

      expect(await events(c.id)).toHaveLength(1);
    });

    it('rejects the same move when it is not an Rx confirm', async () => {
      const c = await caseIn(CaseStatus.AWAITING_DECISION);

      await expect(
        service.transitionWith(
          c.id,
          'J. Park',
          async () => ({ to: CaseStatus.AWAITING_DECISION, payload: {} }),
          { allowRxConfirm: true },
        ),
      ).rejects.toBeInstanceOf(IllegalTransitionError);

      expect(await events(c.id)).toHaveLength(1);
    });

    it.each([
      CaseStatus.RX_REVIEW,
      CaseStatus.QC_RUNNING,
      CaseStatus.QC_FLAGGED,
      CaseStatus.SHIPPED,
      CaseStatus.REMAKE_REVIEW,
    ])('rejects %s -> itself even as an Rx confirm', async (status) => {
      const c = await caseIn(status);

      await expect(
        service.transitionWith(c.id, 'J. Park', confirmIn(status), {
          allowRxConfirm: true,
        }),
      ).rejects.toBeInstanceOf(IllegalTransitionError);

      expect(await events(c.id)).toHaveLength(1);
    });
  });

  // Regression: the decider must take the case lock once. Calling transition()
  // from inside a transaction that already holds the lock waits on itself
  // until Prisma's 5 s transaction timeout.
  it('decide inside transitionWith finishes', async () => {
    const c = await newCase();
    await prisma.case.update({
      where: { id: c.id },
      data: {
        material: Material.ZIRCONIA,
        materialSource: FieldSource.TECHNICIAN,
      },
    });
    const [prep, opposing] = await Promise.all(
      [CaseFileKind.PREP_ARCH, CaseFileKind.OPPOSING_ARCH].map((kind) =>
        prisma.caseFile.create({
          data: { caseId: c.id, kind, storageKey: kind, sha256: 'x' },
        }),
      ),
    );
    await service.transition(c.id, CaseStatus.QC_RUNNING, 'system', {});
    await prisma.qcRun.create({
      data: {
        caseId: c.id,
        attempt: 1,
        prepFileId: prep.id,
        opposingFileId: opposing.id,
        clearanceDoneAt: new Date(),
        minClearanceMm: 0.6,
        minPoint: [1, 2, 3],
        inputHash: 'h',
        warnings: [],
        engineElapsedMs: 5,
      },
    });
    const decider = new QcDecider(service, noRouter);

    const started = Date.now();
    await expect(decider.decide(c.id)).resolves.toBe('flagged');

    expect(Date.now() - started).toBeLessThan(2_000);
    const stored = await prisma.case.findUniqueOrThrow({ where: { id: c.id } });
    expect(stored.status).toBe(CaseStatus.QC_FLAGGED);
  });
});
