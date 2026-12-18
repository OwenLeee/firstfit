/** One entry of a FastAPI validation error body (HTTP 422). */
type ValidationDetail = { type?: unknown; loc?: unknown; msg?: unknown };

/**
 * The error thrown for a failed engine call. Keeps the HTTP status and, for
 * validation errors, only each detail's `type`, `loc` and `msg`: FastAPI also
 * echoes the offending `input` (e.g. the Rx notes), and this message ends up in
 * logs, pg-boss job output and the case's qcError. Any other body is left out.
 */
export function engineError(
  path: string,
  status: number,
  body: unknown,
): Error {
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
  return new Error(`engine ${path} failed: HTTP ${status}${summary}`);
}
