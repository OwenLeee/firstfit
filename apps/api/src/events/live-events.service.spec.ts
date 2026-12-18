import type { MessageEvent } from '@nestjs/common';
import { LiveEvents, PING_INTERVAL_MS } from './live-events.service.js';

describe('LiveEvents', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('pings every interval while a client is subscribed', () => {
    const live = new LiveEvents();
    const received: MessageEvent[] = [];
    const sub = live.stream().subscribe((e) => received.push(e));

    vi.advanceTimersByTime(PING_INTERVAL_MS - 1);
    expect(received).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(received).toEqual([{ type: 'ping', data: {} }]);
    vi.advanceTimersByTime(PING_INTERVAL_MS * 2);
    expect(received).toHaveLength(3);

    sub.unsubscribe();
  });

  it('drops the subscriber and its ping timer when the client leaves', () => {
    const live = new LiveEvents();
    const received: MessageEvent[] = [];
    const a = live.stream().subscribe((e) => received.push(e));
    const b = live.stream().subscribe(() => {});
    expect(live.listening).toBe(true);
    expect(vi.getTimerCount()).toBe(2);

    a.unsubscribe();
    b.unsubscribe();

    expect(live.listening).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    live.publish({ type: 'case.updated', caseId: 'c1', status: 'RECEIVED' });
    vi.advanceTimersByTime(PING_INTERVAL_MS);
    expect(received).toEqual([]);
  });
});
