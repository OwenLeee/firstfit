import { RxExtractionStatus } from '../generated/prisma/enums.js';
import { engineError } from '../qc/engine-error.js';
import {
  isReplaceableStandIn,
  RX_UNAVAILABLE_DETAIL,
  RX_UNREADABLE_DETAIL,
  standInResponse,
} from './stand-in.js';

describe('Rx stand-in', () => {
  const stored = (
    err: unknown,
    confirmedBy: string | null = null,
  ): Parameters<typeof isReplaceableStandIn>[0] => ({
    status: RxExtractionStatus.FAILED,
    response: JSON.parse(JSON.stringify(standInResponse(err))),
    confirmedBy,
  });

  it('keeps no text from the error', () => {
    const res = standInResponse(new Error('refused secret-marker-7f3a'));
    expect(JSON.stringify(res)).not.toContain('secret-marker-7f3a');
  });

  it('says the service was unavailable when the engine could not be reached', () => {
    const res = standInResponse(new TypeError('fetch failed'));

    expect(res.error).toBe(RX_UNAVAILABLE_DETAIL);
    expect(res.merge.issues).toEqual([
      {
        type: 'rx_low_confidence',
        field: 'material',
        detail: RX_UNAVAILABLE_DETAIL,
      },
    ]);
  });

  it('says the notes could not be read when the engine refused them', () => {
    const res = standInResponse(engineError('/v1/rx/extract', 422, undefined));

    expect(res.error).toBe(RX_UNREADABLE_DETAIL);
    expect(res.merge.issues[0].detail).toBe(RX_UNREADABLE_DETAIL);
  });

  it('replaces an unconfirmed stand-in for an unreachable engine', () => {
    expect(isReplaceableStandIn(stored(new Error('engine down')))).toBe(true);
  });

  it('keeps a stand-in a technician confirmed', () => {
    // The guard holds on its own, whatever the case's material source.
    expect(isReplaceableStandIn(stored(new Error('engine down'), 'tech'))).toBe(
      false,
    );
  });

  it('keeps a stand-in for notes the engine refused: it would refuse again', () => {
    expect(
      isReplaceableStandIn(
        stored(engineError('/v1/rx/extract', 422, undefined)),
      ),
    ).toBe(false);
  });

  it('keeps a failed result the engine itself returned', () => {
    expect(
      isReplaceableStandIn({
        status: RxExtractionStatus.FAILED,
        response: { status: 'failed', error: 'model output invalid' },
        confirmedBy: null,
      }),
    ).toBe(false);
  });
});
