import { get, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { APP_OPTIONS } from '../src/app-options.js';
import { AppModule } from '../src/app.module.js';
import { DraftWorker } from '../src/decisions/draft.worker.js';
import { LIVE_PING_MS } from '../src/events/live-events.service.js';
import { IntakeWorker } from '../src/intake/intake.worker.js';
import { BossService } from '../src/jobs/boss.service.js';
import { QcWorker } from '../src/qc/qc.worker.js';
import { Sweeper } from '../src/qc/sweeper.js';
import { RxWorker } from '../src/rx/rx.worker.js';

const within = <T>(p: Promise<T>, ms: number, what: string): Promise<T> =>
  Promise.race([
    p,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`${what} took over ${ms} ms`)), ms),
    ),
  ]);

// The whole app on an ephemeral port with pg-boss started (the job handlers
// are replaced, so no job is taken), closed while a client holds GET /events.
describe('shutdown (integration)', () => {
  let app: INestApplication;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(QcWorker)
      .useValue({})
      .overrideProvider(RxWorker)
      .useValue({})
      .overrideProvider(IntakeWorker)
      .useValue({})
      .overrideProvider(DraftWorker)
      .useValue({})
      .overrideProvider(Sweeper)
      .useValue({})
      // A ping soon after connecting, so the response has started.
      .overrideProvider(LIVE_PING_MS)
      .useValue(50)
      .compile();
    app = moduleRef.createNestApplication({ ...APP_OPTIONS, logger: false });
    await app.listen(0, '127.0.0.1');
  });

  it('closes promptly with an event stream open and ends that stream', async () => {
    const { port } = app.getHttpServer().address() as AddressInfo;
    const boss = app.get(BossService);
    const stop = vi.spyOn(boss.boss, 'stop');
    const res = await within(
      new Promise<IncomingMessage>((resolve, reject) => {
        get({ host: '127.0.0.1', port, path: '/events' }, resolve).on(
          'error',
          reject,
        );
      }),
      2_000,
      'connecting to /events',
    );
    expect(res.statusCode).toBe(200);
    // 'end': the server finished the response, not just dropped the socket.
    const ended = new Promise<void>((resolve, reject) => {
      res.on('end', resolve);
      res.on('error', reject);
      res.resume();
    });

    await within(app.close(), 5_000, 'app.close()');

    await within(ended, 1_000, 'ending the event stream');
    expect(stop).toHaveBeenCalled();
  }, 15_000);
});
