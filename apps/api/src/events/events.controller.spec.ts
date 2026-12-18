import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { EventsModule } from './events.module.js';
import { LIVE_PING_MS, LiveEvents } from './live-events.service.js';

// GET /events over a real HTTP connection, with a short ping interval.
describe('GET /events', () => {
  let app: INestApplication;
  let live: LiveEvents;
  let port: number;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [EventsModule],
    })
      .overrideProvider(LIVE_PING_MS)
      .useValue(20)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
    live = app.get(LiveEvents);
  });

  afterAll(async () => {
    await app.close();
  });

  /**
   * Opens the stream. `opened` settles on its first bytes (the stream is
   * subscribed by then); `done` once the body so far matches `until`.
   */
  function open(until: RegExp) {
    let body = '';
    const req = request({ host: '127.0.0.1', port, path: '/events' });
    let first: () => void = () => {};
    const opened = new Promise<void>((resolve) => (first = resolve));
    const done = new Promise<string>((resolve, reject) => {
      req.on('response', (res) => {
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          body += chunk;
          first();
          if (until.test(body)) resolve(body);
        });
      });
      req.on('error', reject);
    });
    req.end();
    return { req, opened, done };
  }

  async function waitFor(check: () => boolean): Promise<void> {
    for (let i = 0; i < 100 && !check(); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  it('sends a ping on an idle stream', async () => {
    const { req, done } = open(/event: ping\n/);

    expect(await done).toMatch(/event: ping\nid: \d+\ndata: \{\}\n/);

    req.destroy();
    await waitFor(() => !live.listening);
  });

  it('forgets the client once it disconnects', async () => {
    const { req, opened, done } = open(/event: case\.updated/);
    await opened;
    expect(live.listening).toBe(true);
    live.publish({ type: 'case.updated', caseId: 'c1', status: 'RECEIVED' });
    await done;

    req.destroy();
    await waitFor(() => !live.listening);

    expect(live.listening).toBe(false);
  });
});
