import { Logger } from '@nestjs/common';
import { BossService } from './boss.service.js';
import { QUEUES } from './queues.js';

describe('BossService start-up', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** A BossService whose pg-boss is a stub: no database is reached. */
  function withStub(existing: Record<string, string>) {
    process.env.DATABASE_URL ??= 'postgresql://stub@localhost:1/stub';
    const service = new BossService();
    const stub = {
      start: vi.fn(),
      getQueue: vi.fn(async (name: string) =>
        name in existing ? { name, policy: existing[name] } : null,
      ),
      deleteQueue: vi.fn(),
      createQueue: vi.fn(),
      schedule: vi.fn(),
    };
    Object.defineProperty(service, 'boss', { value: stub });
    return { service, stub };
  }

  it('creates the draft queue as exclusive and the rest as standard', async () => {
    const { service, stub } = withStub({});

    await service.onModuleInit();

    const policies = Object.fromEntries(
      stub.createQueue.mock.calls.map(([name, opts]) => [name, opts.policy]),
    );
    expect(policies).toEqual({
      [QUEUES.qcClearance]: 'standard',
      [QUEUES.rxExtract]: 'standard',
      [QUEUES.intake]: 'standard',
      [QUEUES.messageDraft]: 'exclusive',
      [QUEUES.sweep]: 'standard',
    });
  });

  it('only warns about a queue whose stored policy differs; never deletes', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const { service, stub } = withStub({ [QUEUES.messageDraft]: 'standard' });

    await service.onModuleInit();

    expect(stub.deleteQueue).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(QUEUES.messageDraft),
    );
  });
});
