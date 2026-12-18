const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

/** How a script that changes data says it refused a database. */
export type Refusal = {
  /** "Refusing to <action>: ..." */
  action: string;
  /** "Set FORCE_SEED=1 to <target> anyway." */
  target: string;
  /** What the script would delete. */
  why: string;
};

/**
 * Stops unless DATABASE_URL points at this machine or FORCE_SEED=1 is set.
 * For scripts that delete data; call it before any query.
 */
export function requireLocalDatabase(
  refusal: Refusal,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (env.FORCE_SEED === '1') return;
  const raw = env.DATABASE_URL;
  let host: string | null = null;
  try {
    host = raw ? new URL(raw).hostname : null;
  } catch {
    host = null;
  }
  if (host === null || !LOCAL_HOSTS.has(host)) {
    throw new Error(
      `Refusing to ${refusal.action}: DATABASE_URL host is ${host ?? 'missing or unreadable'}, not localhost or 127.0.0.1. ` +
        `${refusal.why} Set FORCE_SEED=1 to ${refusal.target} anyway.`,
    );
  }
}
