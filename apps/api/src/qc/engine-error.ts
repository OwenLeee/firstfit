/** One entry of a FastAPI validation error body (HTTP 422). */
type ValidationDetail = { type?: unknown; loc?: unknown; msg?: unknown };

/**
 * A failed engine call. `permanent` marks a response that would come back the
 * same on a retry: a 4xx other than 408 (timeout) and 429 (rate limit), e.g. a
 * 422 for an empty ROI or notes that are too long. Network errors and timeouts
 * are not EngineErrors and, like 5xx, are worth retrying.
 */
export class EngineError extends Error {
  readonly permanent: boolean;

  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'EngineError';
    this.permanent =
      status >= 400 && status < 500 && status !== 408 && status !== 429;
  }
}

/** Whether a job should stop retrying: the engine refused the request itself. */
export function isPermanentEngineError(err: unknown): boolean {
  return err instanceof EngineError && err.permanent;
}

/**
 * Builds the error thrown for a failed engine call. Keeps the HTTP status and, for
 * validation errors, only each detail's `type`, `loc` and `msg`: FastAPI also
 * echoes the offending `input` (e.g. the Rx notes), and this message ends up in
 * logs, pg-boss job output and the case's qcError. Any other body is left out.
 */
export function engineError(
  path: string,
  status: number,
  body: unknown,
): EngineError {
  const detail = (body as { detail?: unknown } | null | undefined)?.detail;
  const summary = Array.isArray(detail)
    ? ` ${JSON.stringify(
        detail.map((d: ValidationDetail) => ({
          type: d?.type,
          loc: d?.loc,
          msg: d?.msg,
        })),
      )}`
    : '';
  return new EngineError(
    `engine ${path} failed: HTTP ${status}${summary}`,
    status,
  );
}
