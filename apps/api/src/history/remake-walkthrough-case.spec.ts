import { MAGIC_LINK_TTL_HOURS } from '../decisions/magic-link.js';
import { walkthroughTimes } from './remake-walkthrough-case.js';

const DAY = 86_400_000;
const hm = (d: Date) => [d.getHours(), d.getMinutes()];
/** The local calendar day `n` days before `anchor`. */
const dayBefore = (anchor: Date, n: number) => {
  const d = new Date(anchor);
  d.setDate(d.getDate() - n);
  return d.toDateString();
};

describe('walkthroughTimes', () => {
  // A seed run late at night, one at midday and one just after midnight.
  const anchors = [
    new Date(2026, 11, 18, 23, 50),
    new Date(2026, 11, 18, 12, 0),
    new Date(2026, 11, 19, 0, 5),
  ];

  it.each(anchors)(
    'keeps fixed times of day whatever the hour of the run (%s)',
    (anchor) => {
      const t = walkthroughTimes(anchor);
      expect(hm(t.scannedAt)).toEqual([16, 38]);
      expect(hm(t.ingestedAt)).toEqual([16, 38]);
      expect(hm(t.sentAt)).toEqual([16, 42]);
      expect(hm(t.decidedAt)).toEqual([9, 17]);
      expect(hm(t.shippedAt)).toEqual([15, 30]);
      expect(t.scannedAt.toDateString()).toBe(dayBefore(anchor, 29));
      expect(t.decidedAt.toDateString()).toBe(dayBefore(anchor, 28));
      expect(t.shippedAt.toDateString()).toBe(dayBefore(anchor, 21));
    },
  );

  it.each(anchors)(
    'puts the steps in order, QC within seconds (%s)',
    (anchor) => {
      const t = walkthroughTimes(anchor);
      const order = [
        t.scannedAt,
        t.ingestedAt,
        t.startedAt,
        t.measuredAt,
        t.flaggedAt,
        t.sentAt,
        t.decidedAt,
        t.shippedAt,
      ].map((d) => d.getTime());
      expect(order).toEqual([...order].sort((a, b) => a - b));
      expect(t.flaggedAt.getTime() - t.ingestedAt.getTime()).toBeLessThan(
        60_000,
      );
      // Answered before the link ran out.
      expect(t.decidedAt.getTime() - t.sentAt.getTime()).toBeLessThan(
        MAGIC_LINK_TTL_HOURS * 3_600_000,
      );
    },
  );

  it.each(anchors)(
    'ships after every history case and before the run (%s)',
    (anchor) => {
      const t = walkthroughTimes(anchor);
      // The newest history case ships at least 22 days before the run.
      expect(t.shippedAt.getTime()).toBeGreaterThan(
        anchor.getTime() - 22 * DAY,
      );
      expect(t.shippedAt.getTime()).toBeLessThan(anchor.getTime());
    },
  );
});
