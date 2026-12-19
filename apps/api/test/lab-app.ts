import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { verifyCaseLog } from '../src/cases/case-log.js';
import { BossService } from '../src/jobs/boss.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  DECISION_ROUTER,
  type DecisionRouter,
} from '../src/qc/decision-router.js';
import { EngineClient } from '../src/qc/engine.client.js';
import { seedReferenceData } from '../src/reference/reference-data.js';
import { resetToReferenceDoctors } from './reference-only.js';
import {
  clearanceResponse,
  harness,
  type Harness,
  startedCase,
  storylineRx,
} from './rx-fixtures.js';

type Mock = ReturnType<typeof vi.fn>;

/** The message the stub engine renders for every flagged case. */
export const MESSAGE = {
  subject: 'Tooth 36: occlusal clearance',
  body: 'The scan for tooth 36 shows 0.60 mm of occlusal clearance.',
  cited_findings: [],
  options: [
    { key: 'rescan', label: 'Rescan now', consequence: 'Date unchanged.' },
    {
      key: 'proceed',
      label: 'Proceed as is',
      consequence: 'The clearance guarantee does not apply to tooth 36.',
    },
    { key: 'call_me', label: 'Call me', consequence: 'We call you today.' },
  ],
};

/**
 * The whole app on the test database with a stub engine and job queue, for
 * specs that drive a case through the lab's endpoints. Call `setup` in
 * beforeAll, `teardown` in afterAll and `reset` in beforeEach.
 */
export class LabApp {
  app!: INestApplication<App>;
  prisma!: PrismaService;
  router!: DecisionRouter;
  h!: Harness;
  readonly send: Mock = vi.fn();
  readonly engine: Record<
    | 'clearance'
    | 'rxExtract'
    | 'renderMessage'
    | 'draftMessage'
    | 'checkMessage',
    Mock
  > = {
    clearance: vi.fn(),
    rxExtract: vi.fn(),
    renderMessage: vi.fn(),
    draftMessage: vi.fn(),
    checkMessage: vi.fn(),
  };

  async setup(): Promise<void> {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(EngineClient)
      .useValue(this.engine)
      .overrideProvider(BossService)
      .useValue({ send: this.send, boss: { work: vi.fn() } })
      .compile();
    this.app = moduleRef.createNestApplication({ logger: false });
    await this.app.init();
    this.prisma = this.app.get(PrismaService);
    this.router = this.app.get(DECISION_ROUTER);
  }

  async teardown(): Promise<void> {
    await this.app.close();
  }

  async reset(): Promise<void> {
    await resetToReferenceDoctors(this.prisma);
    await seedReferenceData(this.prisma);
    this.h = harness(this.prisma);
    this.send.mockReset().mockResolvedValue('job-id');
    this.engine.renderMessage.mockReset().mockResolvedValue({
      message: MESSAGE,
      guardrail: { passed: true, violations: [] },
    });
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  }

  http() {
    return request(this.app.getHttpServer());
  }

  /** A case flagged at `minMm` and auto-sent; returns its id and a live token. */
  async sentCase(minMm = 0.6): Promise<{ id: string; token: string }> {
    const { id, qcRunId } = await startedCase(this.prisma, this.h);
    this.h.clearance.mockResolvedValue(clearanceResponse(minMm));
    this.h.rxExtract.mockResolvedValue(storylineRx());
    await this.h.qcWorker.handle(id, qcRunId);
    await this.h.rxWorker.handle(id);
    await expect(this.router.route(id)).resolves.toBe('auto');
    const res = await this.http()
      .post(`/cases/${id}/decision-request/link`)
      .expect(200);
    return { id, token: (res.body.dentistUrl as string).split('/d/')[1]! };
  }

  /** The dentist's answer through the magic link. */
  decide(token: string, choice: string, decidedBy = 'DENTIST') {
    return this.http().post(`/d/${token}/decision`).send({ choice, decidedBy });
  }

  /** The case with its events (in order) and decisions. */
  load(id: string) {
    return this.prisma.case.findUniqueOrThrow({
      where: { id },
      include: {
        events: { orderBy: { seq: 'asc' } },
        decisions: { orderBy: { createdAt: 'asc' } },
      },
    });
  }

  /** verifyCaseLog on the case as stored, with its sent decisions. */
  async logCheck(id: string) {
    const c = await this.load(id);
    const sent = c.decisions
      .filter((d) => d.sentAt !== null)
      .map((d) => ({ ...d, sentAt: d.sentAt! }));
    return verifyCaseLog(c.events, c.status, sent);
  }
}
