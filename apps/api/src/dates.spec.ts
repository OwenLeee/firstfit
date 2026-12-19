import { BadRequestException } from '@nestjs/common';
import { checkRequestedOn, localDate } from './dates.js';

describe('calendar dates in the server time zone', () => {
  const tz = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'America/Denver';
  });
  afterAll(() => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  });

  it('localDate of 2026-12-20T01:00Z is 2026-12-19', () => {
    expect(localDate(new Date('2026-12-20T01:00:00Z'))).toBe('2026-12-19');
  });

  // 18:00 in Denver on the 19th is already the 20th in UTC.
  const shippedAt = new Date('2026-12-20T01:00:00Z');
  const now = new Date('2026-12-20T02:30:00Z');

  it('a remake requested on the local day of shipping is accepted when UTC is already the next day', () => {
    expect(checkRequestedOn('2026-12-19', shippedAt, now)).toBe('2026-12-19');
  });

  it('the day before shipping and tomorrow are refused', () => {
    expect(() => checkRequestedOn('2026-12-18', shippedAt, now)).toThrow(
      BadRequestException,
    );
    expect(() => checkRequestedOn('2026-12-20', shippedAt, now)).toThrow(
      BadRequestException,
    );
  });

  it("a missing requestedOn becomes today's local date", () => {
    expect(checkRequestedOn(undefined, shippedAt, now)).toBe('2026-12-19');
  });
});
