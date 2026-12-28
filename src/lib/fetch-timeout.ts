/**
 * Outbound HTTP helpers with bounded timeouts and safe error-body cleanup.
 * Shared with the backup Worker, so keep it free of app imports.
 */

interface FetchTimeoutOptions extends RequestInit {
  timeoutMs: number;
  request?: typeof fetch;
}

/** Runs an outbound fetch with an AbortSignal timeout, preserving caller-injected fetch for tests. */
export function fetchWithTimeout(
  url: string | URL,
  { timeoutMs, request = fetch, signal, ...init }: FetchTimeoutOptions,
): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs);
  return request(url, {
    ...init,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
}

/**
 * Runs an outbound fetch with an AbortSignal timeout and throws on non-2xx responses
 * after safely cancelling the unread response body.
 */
export async function fetchOk(
  url: string | URL,
  options: FetchTimeoutOptions,
  formatError: (status: number) => string,
): Promise<Response> {
  const res = await fetchWithTimeout(url, options);
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(formatError(res.status));
  }
  return res;
}
