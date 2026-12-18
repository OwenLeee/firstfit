import { createHash, randomBytes } from 'node:crypto';
import { config } from '../config.js';

/** How long a dentist link stays valid after it is issued or rotated. */
export const MAGIC_LINK_TTL_HOURS = 24;

/** sha256 hex of a link token; the database stores only this. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * A fresh dentist link token: 32 random bytes, base64url (43 characters). The
 * raw token goes into the link only; keep `tokenHash` and `expiresAt`.
 */
export function issueToken(now: Date): {
  token: string;
  tokenHash: string;
  expiresAt: Date;
} {
  const token = randomBytes(32).toString('base64url');
  return {
    token,
    tokenHash: hashToken(token),
    expiresAt: new Date(now.getTime() + MAGIC_LINK_TTL_HOURS * 3_600_000),
  };
}

/** The dentist page for a token. */
export function dentistUrl(token: string): string {
  return `${config.publicWebUrl}/d/${token}`;
}
