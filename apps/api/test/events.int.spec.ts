import type { MessageEvent } from '@nestjs/common';
import { CaseStatus } from '../src/generated/prisma/enums.js';
import { CaseTransitionsService } from '../src/cases/case-transitions.service.js';
import { LiveEvents } from '../src/events/live-events.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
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
});
