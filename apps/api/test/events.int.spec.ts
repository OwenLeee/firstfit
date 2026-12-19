import type { MessageEvent } from '@nestjs/common';
import {
  CaseFileKind,
  CaseStatus,
  FieldSource,
  Material,
} from '../src/generated/prisma/enums.js';
import { CaseTransitionsService } from '../src/cases/case-transitions.service.js';
import { LiveEvents } from '../src/events/live-events.service.js';
import type { BossService } from '../src/jobs/boss.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import type { DecisionRouter } from '../src/qc/decision-router.js';
import type { EngineClient } from '../src/qc/engine.client.js';
import { QcDecider } from '../src/qc/qc-decider.service.js';
import { QcQueue } from '../src/qc/qc.queue.js';
import { QcWorker } from '../src/qc/qc.worker.js';
import { QC_STUCK_AFTER_MS, Sweeper } from '../src/qc/sweeper.js';
import {
  REFERENCE_IDS,
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';

const ROI = {
  center: [1.5, -2.25, 10] as [number, number, number],
  radius_mm: 6,
};

describe('live case updates (integration)', () => {
  let prisma: PrismaService;
  let live: LiveEvents;
  let service: CaseTransitionsService;
  let received: MessageEvent[];
  let sub: { unsubscribe(): void };

  beforeAll(() => {
    prisma = new PrismaService();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetCaseData(prisma);
    await seedReferenceData(prisma);
    live = new LiveEvents();
    service = new CaseTransitionsService(prisma, live);
    received = [];
    sub = live.stream().subscribe((e) => {
      if (e.type !== 'ping') received.push(e);
    });
  });
  afterEach(() => sub.unsubscribe());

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

  it('publishes a created case and each committed transition', async () => {
    const c = await newCase();
    expect(received).toEqual([
      {
        type: 'case.updated',
        data: { caseId: c.id, status: CaseStatus.RECEIVED },
      },
    ]);
    await service.transition(c.id, CaseStatus.QC_RUNNING, 'system', {});
    expect(received[1]).toEqual({
      type: 'case.updated',
      data: { caseId: c.id, status: CaseStatus.QC_RUNNING },
    });
  });

  it('publishes nothing when apply throws', async () => {
    const c = await newCase();
    received.length = 0;
    await expect(
      service.transition(c.id, CaseStatus.QC_RUNNING, 'system', {}, () =>
        Promise.reject(new Error('boom')),
      ),
    ).rejects.toThrow('boom');
    expect(received).toEqual([]);
  });

  it('publishes nothing when the plan returns null', async () => {
    const c = await newCase();
    received.length = 0;
    expect(await service.transitionWith(c.id, 'system', async () => null)).toBe(
      null,
    );
    expect(received).toEqual([]);
  });

  it('works without a bus', async () => {
    const quiet = new CaseTransitionsService(prisma);
    const c = await quiet.createCase({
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
  });

  describe('QC errors', () => {
    const send = vi.fn();
    const boss = { send } as unknown as BossService;
    const noRouter: DecisionRouter = {
      route: () => Promise.resolve('skipped'),
      sendDraftJob: () => Promise.resolve(null),
    };
    let queue: QcQueue;

    beforeEach(() => {
      send.mockReset().mockResolvedValue('job-id');
      queue = new QcQueue(prisma, service, boss);
    });

    /** A QC_RUNNING case with a technician-set material (no Rx job). */
    async function runningCase(): Promise<string> {
      const c = await newCase();
      await prisma.case.update({
        where: { id: c.id },
        data: {
          material: Material.ZIRCONIA,
          materialSource: FieldSource.TECHNICIAN,
        },
      });
      await prisma.caseFile.createMany({
        data: [
          {
            caseId: c.id,
            kind: CaseFileKind.PREP_ARCH,
            storageKey: 'p',
            sha256: 'x',
          },
          {
            caseId: c.id,
            kind: CaseFileKind.OPPOSING_ARCH,
            storageKey: 'o',
            sha256: 'y',
          },
        ],
      });
      await queue.start(c.id);
      received.length = 0;
      return c.id;
    }

    const running = (caseId: string) => [
      { type: 'case.updated', data: { caseId, status: CaseStatus.QC_RUNNING } },
    ];

    it('publishes when a QC job fails for good', async () => {
      const id = await runningCase();
      const worker = new QcWorker(
        prisma,
        {} as EngineClient,
        new QcDecider(service, noRouter),
        boss,
        service,
      );

      await worker.onFinalFailure(id, 'engine down');

      expect(
        (await prisma.case.findUniqueOrThrow({ where: { id } })).qcError,
      ).toBe('engine down');
      expect(received).toEqual(running(id));
    });

    it('publishes when the sweeper marks a stuck run', async () => {
      const id = await runningCase();
      const sweeper = new Sweeper(prisma, boss, noRouter, service);

      await expect(
        sweeper.markStuckQc(new Date(Date.now() + QC_STUCK_AFTER_MS + 1_000)),
      ).resolves.toBe(1);

      expect(received).toEqual(running(id));
    });

    it('publishes when a retry clears the error', async () => {
      const id = await runningCase();
      await prisma.case.update({
        where: { id },
        data: { qcError: 'engine down' },
      });

      await queue.resend(id);

      expect(received).toEqual(running(id));
    });

    it('publishes when a QC job cannot be enqueued', async () => {
      const id = await runningCase();
      await prisma.case.update({
        where: { id },
        data: { qcError: 'engine down' },
      });
      send.mockRejectedValue(new Error('queue down secret-marker-7f3a'));

      await expect(queue.resend(id)).rejects.toThrow('queue down');

      const { qcError } = await prisma.case.findUniqueOrThrow({
        where: { id },
      });
      expect(qcError).toMatch(/failed to enqueue/);
      expect(qcError).not.toContain('secret-marker-7f3a');
      // Once for the cleared error, once for the enqueue failure.
      expect(received).toEqual([...running(id), ...running(id)]);
    });
  });
});
