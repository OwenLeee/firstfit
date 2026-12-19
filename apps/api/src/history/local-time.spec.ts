import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { nextLocalDay } from './local-time.js';

describe('nextLocalDay', () => {
  // A zone with daylight saving; Node reads TZ again when it changes.
  const saved = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'America/New_York';
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  });

  it('keeps the local time across the autumn change, 25 hours later', () => {
    const before = new Date(2026, 9, 31, 9, 30); // Sat 31 Oct, 09:30 EDT
    const next = nextLocalDay(before);
    expect([next.getDate(), next.getHours(), next.getMinutes()]).toEqual([1, 9, 30]);
    expect(next.getTime() - before.getTime()).toBe(25 * 3_600_000);
    // 24 hours on would read 08:30.
    expect(new Date(before.getTime() + 24 * 3_600_000).getHours()).toBe(8);
  });

  it('keeps the local time across the spring change, 23 hours later', () => {
    const before = new Date(2026, 2, 7, 17, 45); // Sat 7 Mar, 17:45 EST
    const next = nextLocalDay(before);
    expect([next.getDate(), next.getHours(), next.getMinutes()]).toEqual([8, 17, 45]);
    expect(next.getTime() - before.getTime()).toBe(23 * 3_600_000);
    // 24 hours on would read 18:45, outside office hours.
    expect(new Date(before.getTime() + 24 * 3_600_000).getHours()).toBe(18);
  });
});
