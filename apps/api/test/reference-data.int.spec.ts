import { CaseStatus } from '../src/generated/prisma/enums.js';
import { CaseTransitionsService } from '../src/cases/case-transitions.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  REFERENCE_IDS,
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';

describe('reference data (integration)', () => {
  let prisma: PrismaService;

  beforeAll(() => {
    prisma = new PrismaService();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetCaseData(prisma);
  });

  it('seedReferenceData twice leaves 1 lab, 4 thresholds, 2 doctors, 1 policy', async () => {
    await seedReferenceData(prisma);
    await seedReferenceData(prisma);

    expect(await prisma.lab.count()).toBe(1);
    expect(await prisma.labThreshold.count()).toBe(4);
    expect(await prisma.doctor.count()).toBe(2);
    expect(await prisma.autoSendPolicy.count()).toBe(1);
    const policy = await prisma.autoSendPolicy.findFirstOrThrow();
    expect(policy).toMatchObject({
      id: REFERENCE_IDS.policy3,
      number: 3,
      findingType: 'CLEARANCE',
      material: 'ZIRCONIA',
      enabled: true,
    });
  });

  it('resetCaseData removes cases and events but keeps reference rows', async () => {
    await seedReferenceData(prisma);
    const transitions = new CaseTransitionsService(prisma);
    const c = await transitions.createCase({
      labId: REFERENCE_IDS.lab,
      doctorId: REFERENCE_IDS.doctorLee,
      toothFdi: 36,
      roi: { center: [0, 0, 0], radius_mm: 4 },
      rxStructured: {},
      rxNotes: '',
      scanSubmittedAt: new Date(),
      actor: 'tech',
    });
    expect(c.status).toBe(CaseStatus.RECEIVED);

    await resetCaseData(prisma);

    expect(await prisma.case.count()).toBe(0);
    expect(await prisma.caseEvent.count()).toBe(0);
    expect(await prisma.lab.count()).toBe(1);
    expect(await prisma.doctor.count()).toBe(2);
    expect(await prisma.autoSendPolicy.count()).toBe(1);
  });
});
