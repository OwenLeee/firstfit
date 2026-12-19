import { EngineError } from '../qc/engine-error.js';

const STABLE = /^[A-Za-z0-9_.-]{1,64}$/;

/**
 * What can be logged or stored about an error: its class name plus a stable
 * code (a Prisma error code, an S3 error name and HTTP status), never its
 * message, which can carry file contents, query values or internal hosts.
 * An EngineError's message is already reduced to the path, status and
 * validation summary (see engineError), so it is kept.
 */
export function errorCode(err: unknown): string {
  if (err instanceof EngineError) return err.message;
  if (!(err instanceof Error)) return typeof err;
  const e = err as Error & {
    code?: unknown;
    $metadata?: { httpStatusCode?: unknown };
  };
  const parts = [STABLE.test(err.name) ? err.name : err.constructor.name];
  if (typeof e.code === 'string' && STABLE.test(e.code)) parts.push(e.code);
  const status = e.$metadata?.httpStatusCode;
  if (typeof status === 'number') parts.push(`HTTP ${status}`);
  return parts.join(' ');
}

/** The HTTP status an S3 error came with, if it is one. */
export function storageStatus(err: unknown): number | undefined {
  const status = (err as { $metadata?: { httpStatusCode?: unknown } } | null)
    ?.$metadata?.httpStatusCode;
  return typeof status === 'number' ? status : undefined;
}
