import { CaseStatus } from '../generated/prisma/enums.js';
import { buildTimeline } from './timeline.js';

const T0 = Date.parse('2026-12-17T10:00:00.000Z');
const at = (s: number) => new Date(T0 + s * 1000);

const event = (
  seq: number,
  fromStatus: CaseStatus | null,
  toStatus: CaseStatus,
  actor = 'system',
  payload: Record<string, unknown> = {},
) => ({ seq, fromStatus, toStatus, actor, payload, createdAt: at(seq * 10) });

const base = { scanSubmittedAt: at(0), ingestedAt: at(1) };
const S = CaseStatus;

describe('buildTimeline', () => {
  it('shows a technician confirm that leaves RX_REVIEW', () => {
    const steps = buildTimeline({ ...base, status: S.QC_FLAGGED }, [
      event(1, null, S.RECEIVED),
      event(2, S.RECEIVED, S.QC_RUNNING),
      event(3, S.QC_RUNNING, S.RX_REVIEW, 'system', { attempt: 1 }),
      event(4, S.RX_REVIEW, S.QC_FLAGGED, 'Lab technician', {
        material: 'ZIRCONIA',
        confirmed_by: 'Lab technician',
      }),
    ]);
    expect(steps.map((s) => s.label)).toEqual([
      'Scan submitted',
      'Ingested',
      'QC done',
      'Rx confirmed by Lab technician',
      'Dentist notified',
    ]);
    expect(steps.at(-1)?.at).toBeNull();
  });

  it('waits for QC while the case is running and for nothing once decided', () => {
    const running = buildTimeline({ ...base, status: S.QC_RUNNING }, [
      event(1, null, S.RECEIVED),
      event(2, S.RECEIVED, S.QC_RUNNING),
    ]);
    expect(running.at(-1)).toMatchObject({ label: 'QC done', at: null });
    const shipped = buildTimeline({ ...base, status: S.SHIPPED }, []);
    expect(shipped.every((s) => s.at !== null)).toBe(true);
  });
});
