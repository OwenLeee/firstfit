import { engineError, isPermanentEngineError } from './engine-error.js';

describe('engineError', () => {
  it('keeps type, loc and msg of a 422 but never the echoed input', () => {
    const notes = '#36 FCZ, A2, secret patient remark';
    const err = engineError('/v1/rx/extract', 422, {
      detail: [
        {
          type: 'string_too_long',
          loc: ['body', 'notes'],
          msg: 'String should have at most 4000 characters',
          input: notes,
          ctx: { max_length: 4000 },
        },
      ],
    });

    expect(err.message).toBe(
      'engine /v1/rx/extract failed: HTTP 422 [{"type":"string_too_long","loc":["body","notes"],"msg":"String should have at most 4000 characters"}]',
    );
    expect(err.message).not.toContain('secret');
  });

  it('leaves out any other error body', () => {
    const err = engineError('/v1/clearance', 500, {
      detail: 'boom with prep_key cases/x/prep.stl',
    });

    expect(err.message).toBe('engine /v1/clearance failed: HTTP 500');
  });

  it('copes with no body', () => {
    expect(engineError('/v1/clearance', 502, undefined).message).toBe(
      'engine /v1/clearance failed: HTTP 502',
    );
  });

  it('keeps the status and marks a 4xx as permanent', () => {
    const err = engineError('/v1/clearance', 422, { detail: [] });

    expect(err.status).toBe(422);
    expect(err.permanent).toBe(true);
    expect(isPermanentEngineError(err)).toBe(true);
  });

  it.each([500, 502, 503, 408, 429])(
    'treats HTTP %i as worth retrying',
    (status) => {
      const err = engineError('/v1/clearance', status, undefined);

      expect(err.permanent).toBe(false);
      expect(isPermanentEngineError(err)).toBe(false);
    },
  );

  it('treats a network error as worth retrying', () => {
    expect(isPermanentEngineError(new TypeError('fetch failed'))).toBe(false);
    expect(isPermanentEngineError('boom')).toBe(false);
  });
});
