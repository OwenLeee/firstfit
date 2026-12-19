import { randomUUID } from 'node:crypto';
import {
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { CaseTransitionsService } from '../src/cases/case-transitions.service.js';
import {
  CaseFileKind,
  CaseStatus,
  IntakeKind,
} from '../src/generated/prisma/enums.js';
import { config } from '../src/config.js';
import { IntakeWorker } from '../src/intake/intake.worker.js';
import { BossService } from '../src/jobs/boss.service.js';
import { QUEUES } from '../src/jobs/queues.js';
import { SCENARIOS } from '../src/intake/scenarios.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { DECISION_ROUTER } from '../src/qc/decision-router.js';
import { DraftWorker } from '../src/decisions/draft.worker.js';
import { QcWorker } from '../src/qc/qc.worker.js';
import { Sweeper } from '../src/qc/sweeper.js';
import {
  REFERENCE_IDS,
  resetCaseData,
  seedReferenceData,
} from '../src/reference/reference-data.js';
import { RxWorker } from '../src/rx/rx.worker.js';
import { StorageService } from '../src/storage/storage.service.js';
import { QcQueue } from '../src/qc/qc.queue.js';
import { harness, putOnHold, ROI, type Harness } from './rx-fixtures.js';

const s3 = config.s3;
const client = new S3Client({
  endpoint: s3.endpoint,
  region: 'us-east-1',
  forcePathStyle: true,
  credentials: { accessKeyId: s3.accessKey, secretAccessKey: s3.secretKey },
});

describe('portal intake (integration)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let storage: StorageService;
  let h: Harness;
  let worker: IntakeWorker;
  const keys: string[] = [];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(QcWorker)
      .useValue({})
      .overrideProvider(RxWorker)
      .useValue({})
      .overrideProvider(IntakeWorker)
      .useValue({})
      .overrideProvider(Sweeper)
      .useValue({})
      .overrideProvider(DECISION_ROUTER)
      .useValue({ route: vi.fn() })
      .overrideProvider(DraftWorker)
      .useValue({})
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    prisma = app.get(PrismaService);
    storage = app.get(StorageService, { strict: false });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await resetCaseData(prisma);
    await seedReferenceData(prisma);
    h = harness(prisma);
    worker = makeWorker(storage);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    const files = await prisma.caseFile.findMany({
      select: { storageKey: true },
    });
    for (const k of [...keys.splice(0), ...files.map((f) => f.storageKey)]) {
      await client.send(new DeleteObjectCommand({ Bucket: s3.bucket, Key: k }));
    }
  });

  function makeWorker(st: Pick<StorageService, 'getObject' | 'copyObject'>) {
    return new IntakeWorker(
      prisma,
      new CaseTransitionsService(prisma),
      new QcQueue(prisma, new CaseTransitionsService(prisma), {
        send: h.send,
      } as never),
      st as StorageService,
      {} as never,
    );
  }

  /** Uploads a small mesh set under a unique prefix and returns the prefix. */
  async function uploadMeshes(tag: string): Promise<string> {
    const prefix = `test-intake/${randomUUID()}/`;
    const put = async (name: string, body: string) => {
      keys.push(prefix + name);
      await client.send(
        new PutObjectCommand({
          Bucket: s3.bucket,
          Key: prefix + name,
          Body: body,
        }),
      );
    };
    await put('prep.stl', `prep ${tag}`);
    await put('opposing.stl', `opposing ${tag}`);
    await put('case.json', JSON.stringify({ roi: ROI, toothFdi: 36 }));
    return prefix;
  }

  async function submitNew(
    meshPrefix: string,
    scenario = SCENARIOS['fcz-auto'],
  ) {
    return prisma.intakeSubmission.create({
      data: {
        kind: IntakeKind.NEW,
        scanSubmittedAt: new Date('2026-12-01T09:00:00Z'),
        rawPayload: {
          scenario: 'fcz-auto',
          doctorId: scenario.doctorId,
          meshPrefix,
          rxStructured: scenario.rxStructured,
          rxNotes: scenario.rxNotes,
        },
      },
    });
  }

  const http = () => request(app.getHttpServer());

  it('simulate creates a case with scanSubmittedAt and ingestedAt', async () => {
    const res = await http()
      .post('/intake/simulate')
      .send({ scenario: 'rx-conflict' })
      .expect(202);
    const sub = await prisma.intakeSubmission.findUniqueOrThrow({
      where: { id: res.body.submissionId },
    });
    expect(sub.kind).toBe(IntakeKind.NEW);
    expect(sub.caseId).toBeNull();

    // Process it against test meshes (the scenario's own prefix is seeded elsewhere).
    const prefix = await uploadMeshes('a');
    const payload = sub.rawPayload as Record<string, unknown>;
    await prisma.intakeSubmission.update({
      where: { id: sub.id },
      data: { rawPayload: { ...payload, meshPrefix: prefix } },
    });
    expect(await worker.handle(sub.id)).toBe('processed');

    const done = await prisma.intakeSubmission.findUniqueOrThrow({
      where: { id: sub.id },
    });
    const c = await prisma.case.findUniqueOrThrow({
      where: { id: done.caseId! },
      include: { files: true },
    });
    expect(done.processedAt).not.toBeNull();
    expect(c.status).toBe(CaseStatus.QC_RUNNING);
    expect(c.doctorId).toBe(REFERENCE_IDS.doctorNovak);
    expect(c.scanSubmittedAt).toEqual(sub.scanSubmittedAt);
    expect(c.ingestedAt.getTime()).toBeGreaterThanOrEqual(
      sub.receivedAt.getTime(),
    );
    expect(c.rxNotes).toBe('#36 zirc crown, shade A3');
    expect(c.files.map((f) => f.kind).sort()).toEqual([
      CaseFileKind.OPPOSING_ARCH,
      CaseFileKind.PREP_ARCH,
    ]);
    expect(await prisma.qcRun.count({ where: { caseId: c.id } })).toBe(1);
  });

  it('lists the scenarios with the doctor names', async () => {
    const res = await http().get('/intake/scenarios').expect(200);
    expect(res.body).toEqual([
      expect.objectContaining({ key: 'fcz-auto', doctorName: 'Dr. A. Lee' }),
      expect.objectContaining({
        key: 'rx-conflict',
        doctorName: 'Dr. M. Novak',
      }),
    ]);
  });

  it('rejects an unknown scenario', async () => {
    await http()
      .post('/intake/simulate')
      .send({ scenario: 'nope' })
      .expect(400);
  });

  it('rescan of a non-ON_HOLD case is 409', async () => {
    const sub = await submitNew(await uploadMeshes('a'));
    await worker.handle(sub.id);
    const { caseId } = await prisma.intakeSubmission.findUniqueOrThrow({
      where: { id: sub.id },
    });
    const before = await prisma.intakeSubmission.count();
    const res = await http()
      .post('/intake/simulate/rescan')
      .send({ caseId })
      .expect(409);
    expect(res.body.message).toBe(
      'This case is no longer waiting for a rescan.',
    );
    expect(await prisma.intakeSubmission.count()).toBe(before);
    await http()
      .post('/intake/simulate/rescan')
      .send({ caseId: randomUUID() })
      .expect(404);
  });

  it('rescan attaches new files and starts run 2', async () => {
    const sub = await submitNew(await uploadMeshes('v1'));
    await worker.handle(sub.id);
    const { caseId } = await prisma.intakeSubmission.findUniqueOrThrow({
      where: { id: sub.id },
    });
    // The first scan came in through the portal.
    const first = await prisma.caseEvent.findFirstOrThrow({
      where: {
        caseId: caseId!,
        fromStatus: CaseStatus.RECEIVED,
        toStatus: CaseStatus.QC_RUNNING,
      },
    });
    expect(first.actor).toBe('portal');
    await h.transitions.transition(
      caseId!,
      CaseStatus.QC_FLAGGED,
      'system',
      {},
    );
    await putOnHold(h, caseId!);

    const res = await http()
      .post('/intake/simulate/rescan')
      .send({ caseId })
      .expect(202);
    const rescan = await prisma.intakeSubmission.findUniqueOrThrow({
      where: { id: res.body.submissionId },
    });
    expect(rescan.kind).toBe(IntakeKind.RESCAN);
    expect(rescan.caseId).toBe(caseId);
    await prisma.intakeSubmission.update({
      where: { id: rescan.id },
      data: { rawPayload: { meshPrefix: await uploadMeshes('v2') } },
    });

    expect(await worker.handle(rescan.id)).toBe('processed');
    const c = await prisma.case.findUniqueOrThrow({ where: { id: caseId! } });
    const runs = await prisma.qcRun.findMany({
      where: { caseId: caseId! },
      orderBy: { attempt: 'asc' },
    });
    const files = await prisma.caseFile.findMany({
      where: { caseId: caseId! },
    });
    expect(c.status).toBe(CaseStatus.QC_RUNNING);
    expect(runs.map((r) => r.attempt)).toEqual([1, 2]);
    expect(files).toHaveLength(4);
    const prep2 = files.find((f) =>
      f.storageKey.startsWith(`cases/${caseId}/${rescan.id}/prep`),
    );
    expect(runs[1]!.prepFileId).toBe(prep2!.id);
    expect(runs[0]!.prepFileId).not.toBe(prep2!.id);
    // The rescan came in through the portal, like the first scan.
    const started = await prisma.caseEvent.findFirstOrThrow({
      where: {
        caseId: caseId!,
        fromStatus: CaseStatus.ON_HOLD,
        toStatus: CaseStatus.QC_RUNNING,
      },
    });
    expect(started.actor).toBe('portal');
  });

  async function onHoldCase() {
    const sub = await submitNew(await uploadMeshes('v1'));
    await worker.handle(sub.id);
    const { caseId } = await prisma.intakeSubmission.findUniqueOrThrow({
      where: { id: sub.id },
    });
    await h.transitions.transition(
      caseId!,
      CaseStatus.QC_FLAGGED,
      'system',
      {},
    );
    await putOnHold(h, caseId!);
    return caseId!;
  }

  async function rescanSubmission(caseId: string, tag: string) {
    return prisma.intakeSubmission.create({
      data: {
        kind: IntakeKind.RESCAN,
        caseId,
        scanSubmittedAt: new Date(),
        rawPayload: { meshPrefix: await uploadMeshes(tag) },
      },
    });
  }

  it('rescan retry after QC moved on does not start again', async () => {
    const caseId = await onHoldCase();
    const rescan = await rescanSubmission(caseId, 'v2');
    expect(await worker.handle(rescan.id)).toBe('processed');
    // Crash before processedAt, then the run reaches a result.
    await prisma.intakeSubmission.update({
      where: { id: rescan.id },
      data: { processedAt: null },
    });
    await h.transitions.transition(caseId, CaseStatus.QC_PASSED, 'system', {});

    expect(await worker.handle(rescan.id)).toBe('processed');
    expect(await prisma.qcRun.count({ where: { caseId } })).toBe(2);
    expect(
      (await prisma.case.findUniqueOrThrow({ where: { id: caseId } })).status,
    ).toBe(CaseStatus.QC_PASSED);
  });

  it('a superseded rescan is recorded without starting QC', async () => {
    const caseId = await onHoldCase();
    const first = await rescanSubmission(caseId, 'v2');
    const second = await rescanSubmission(caseId, 'v3');
    expect(await worker.handle(first.id)).toBe('processed');
    expect(await worker.handle(second.id)).toBe('processed');
    expect(await prisma.qcRun.count({ where: { caseId } })).toBe(2);
    const done = await prisma.intakeSubmission.findUniqueOrThrow({
      where: { id: second.id },
    });
    expect(done.processedAt).not.toBeNull();
  });

  it('processing a submission twice is skipped', async () => {
    const sub = await submitNew(await uploadMeshes('a'));
    expect(await worker.handle(sub.id)).toBe('processed');
    expect(await worker.handle(sub.id)).toBe('skipped');
    expect(await prisma.case.count()).toBe(1);
    expect(await prisma.qcRun.count()).toBe(1);
  });

  it('retry after partial processing reuses the case', async () => {
    const sub = await submitNew(await uploadMeshes('a'));
    const failing = {
      getObject: storage.getObject.bind(storage),
      copyObject: vi.fn().mockRejectedValue(new Error('storage down')),
    };
    await expect(makeWorker(failing).handle(sub.id)).rejects.toThrow(
      'storage down',
    );
    const mid = await prisma.intakeSubmission.findUniqueOrThrow({
      where: { id: sub.id },
    });
    expect(mid.caseId).not.toBeNull();
    expect(mid.processedAt).toBeNull();
    expect(await prisma.case.count()).toBe(1);

    expect(await worker.handle(sub.id)).toBe('processed');
    // A third delivery after a crash between QC start and processedAt.
    await prisma.intakeSubmission.update({
      where: { id: sub.id },
      data: { processedAt: null },
    });
    expect(await worker.handle(sub.id)).toBe('processed');

    expect(await prisma.case.count()).toBe(1);
    expect(await prisma.caseFile.count()).toBe(2);
    expect(await prisma.qcRun.count()).toBe(1);
    const c = await prisma.case.findUniqueOrThrow({
      where: { id: mid.caseId! },
    });
    expect(c.status).toBe(CaseStatus.QC_RUNNING);
  });

  const job = (submissionId: string, retryCount: number) => ({
    data: { submissionId },
    retryCount,
    retryLimit: 2,
  });

  const MARKER = 'secret-marker-7f3a';

  /** Storage whose copies fail, after the case exists. */
  const copyFails = () => ({
    getObject: storage.getObject.bind(storage),
    copyObject: vi.fn().mockRejectedValue(
      new S3ServiceException({
        name: 'AccessDenied',
        $fault: 'client',
        message: `denied on ${MARKER}`,
        $metadata: { httpStatusCode: 403 },
      }),
    ),
  });

  it('a final intake failure after the case exists shows on the case', async () => {
    const sub = await submitNew(await uploadMeshes('a'));
    const failing = makeWorker(copyFails());
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});

    // Not the last attempt: retried, nothing recorded yet.
    await expect(failing.processJob(job(sub.id, 0))).rejects.toThrow(MARKER);
    const { caseId } = await prisma.intakeSubmission.findUniqueOrThrow({
      where: { id: sub.id },
    });
    expect(
      (await prisma.case.findUniqueOrThrow({ where: { id: caseId! } })).qcError,
    ).toBeNull();

    await expect(failing.processJob(job(sub.id, 2))).rejects.toThrow(MARKER);
    const c = await prisma.case.findUniqueOrThrow({ where: { id: caseId! } });
    expect(c.status).toBe(CaseStatus.RECEIVED);
    expect(c.qcError).toBe('scan intake could not copy the scan files; retry');
    // Logged by class and status only.
    expect(error).toHaveBeenCalledWith(
      `intake of submission ${sub.id} failed: AccessDenied HTTP 403`,
    );
    expect(JSON.stringify(error.mock.calls)).not.toContain(MARKER);
  });

  it('a final intake failure on missing scan files says so on the case', async () => {
    // case.json only: the case is created, the meshes are not there.
    const prefix = `test-intake/${randomUUID()}/`;
    keys.push(`${prefix}case.json`);
    await client.send(
      new PutObjectCommand({
        Bucket: s3.bucket,
        Key: `${prefix}case.json`,
        Body: JSON.stringify({ roi: ROI, toothFdi: 36 }),
      }),
    );
    const sub = await submitNew(prefix);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});

    await expect(worker.processJob(job(sub.id, 2))).rejects.toThrow();

    const c = await prisma.case.findFirstOrThrow();
    expect(c.qcError).toBe(
      'scan intake could not find the scan files; check them and retry',
    );
  });

  it('Retry QC after a failed intake re-sends the intake job and it completes', async () => {
    const sub = await submitNew(await uploadMeshes('a'));
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    await expect(
      makeWorker(copyFails()).processJob(job(sub.id, 2)),
    ).rejects.toThrow();
    const { caseId } = await prisma.intakeSubmission.findUniqueOrThrow({
      where: { id: sub.id },
    });
    const send = vi.spyOn(app.get(BossService), 'send');

    await http().post(`/cases/${caseId}/qc/retry`).expect(202);

    expect(send).toHaveBeenCalledWith(QUEUES.intake, { submissionId: sub.id });
    const c = await prisma.case.findUniqueOrThrow({ where: { id: caseId! } });
    expect(c.qcError).toBeNull();
    expect(c.status).toBe(CaseStatus.RECEIVED);
    // The re-sent job, run by a worker whose storage works, starts QC.
    expect(await worker.processJob(job(sub.id, 0))).toBe('processed');
    expect(
      (await prisma.case.findUniqueOrThrow({ where: { id: caseId! } })).status,
    ).toBe(CaseStatus.QC_RUNNING);
  });

  it('Retry QC on a received case with no unprocessed submission is 409', async () => {
    const sub = await submitNew(await uploadMeshes('a'));
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    await expect(
      makeWorker(copyFails()).processJob(job(sub.id, 2)),
    ).rejects.toThrow();
    const { caseId } = await prisma.intakeSubmission.update({
      where: { id: sub.id },
      data: { processedAt: new Date() },
    });

    await http().post(`/cases/${caseId}/qc/retry`).expect(409);

    expect(
      (await prisma.case.findUniqueOrThrow({ where: { id: caseId! } })).qcError,
    ).not.toBeNull();
  });

  it('a final intake failure before any case is logged', async () => {
    // No case.json under the prefix: the case cannot be created.
    const sub = await submitNew(`test-intake/${randomUUID()}/`);
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});

    await expect(worker.processJob(job(sub.id, 2))).rejects.toThrow();

    expect(await prisma.case.count()).toBe(0);
    expect(error).toHaveBeenCalledWith(
      `intake of submission ${sub.id} failed: NoSuchKey HTTP 404`,
    );
  });

  it('a submission whose job cannot be queued is not kept', async () => {
    const boss = app.get(BossService);
    vi.spyOn(boss, 'send').mockRejectedValueOnce(new Error('queue down'));

    await http()
      .post('/intake/simulate')
      .send({ scenario: 'fcz-auto' })
      .expect(500);

    expect(await prisma.intakeSubmission.count()).toBe(0);
  });
});
