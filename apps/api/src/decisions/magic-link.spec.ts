import { dentistUrl, hashToken, issueToken } from './magic-link.js';

describe('magic link', () => {
  const now = new Date('2026-12-17T10:00:00Z');

  it('issues a 43-character base64url token', () => {
    const { token } = issueToken(now);

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('stores only the hash of the token', () => {
    const { token, tokenHash } = issueToken(now);

    expect(hashToken(token)).toBe(tokenHash);
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenHash).not.toContain(token);
  });

  it('issues a different token each time', () => {
    const a = issueToken(now);
    const b = issueToken(now);

    expect(a.token).not.toBe(b.token);
    expect(a.tokenHash).not.toBe(b.tokenHash);
  });

  it('expires 24 hours after issue', () => {
    const { expiresAt } = issueToken(now);

    expect(expiresAt.getTime() - now.getTime()).toBe(24 * 60 * 60 * 1000);
  });

  it('builds the dentist url on the public web url', () => {
    const prev = process.env.PUBLIC_WEB_URL;
    process.env.PUBLIC_WEB_URL = 'https://lab.example/';
    try {
      expect(dentistUrl('abc')).toBe('https://lab.example/d/abc');
    } finally {
      if (prev === undefined) delete process.env.PUBLIC_WEB_URL;
      else process.env.PUBLIC_WEB_URL = prev;
    }
  });
});
