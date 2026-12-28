/**
 * Zero-dependency structured JSON logger shared by `offroast` and `offroast-backup`.
 * Kept free of `node:*` and `import.meta` references so the backup Worker runs in
 * workerd without `nodejs_compat`. `src/lib/log-context.ts` registers `AsyncLocalStorage`
 * in the main Worker and middleware.
 */

export type LogLevel = "info" | "warn" | "error";
export type WorkerName = "offroast" | "offroast-backup";

export interface LogContext {
  worker?: WorkerName;
  requestId?: string;
  jobId?: string;
}

export interface LogContextStore {
  getStore(): LogContext | undefined;
  run<T>(store: LogContext, fn: () => T): T;
}

export type ErrorFields = {
  errorName: string;
  errorCode?: string;
  errorMessage?: string;
};

const DEFAULT_WORKER: WorkerName = "offroast";
const MAX_REQUEST_ID_LENGTH = 128;
const VALID_REQUEST_ID = /^[A-Za-z0-9._:/-]+$/;

const EMAIL_PATTERN = /[^\s<>"'(),;:@]+@[^\s<>"'(),;:]+/g;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const PEM_KEY_PATTERN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const QUERY_STRING_PATTERN = /(https?:\/\/[^\s?#]+|\/[^\s?#]+)\?[^\s#"'<>)]+/g;
const SENSITIVE_KEY_PATTERN =
  /^(authorization|cookie|set-cookie|api[_-]?key|private[_-]?key|secret|password|session[_-]?token|bearer[_-]?token)$/i;

let asyncStore: LogContextStore | null = null;
const fallbackStack: LogContext[] = [];

/** Registers an `AsyncLocalStorage`-compatible store for async correlation propagation. */
export function registerLogContextStore(store: LogContextStore): void {
  asyncStore = store;
}

/** Returns the active correlation context (worker, requestId, jobId), if any. */
export function getLogContext(): LogContext {
  if (asyncStore) return asyncStore.getStore() ?? {};
  return fallbackStack.at(-1) ?? {};
}

/** Runs `fn` with merged log correlation context across synchronous or async boundaries. */
export function withLogContext<T>(ctx: LogContext, fn: () => T): T {
  const merged: LogContext = { ...getLogContext(), ...ctx };
  if (asyncStore) return asyncStore.run(merged, fn);
  fallbackStack.push(merged);
  const pop = () => {
    const idx = fallbackStack.lastIndexOf(merged);
    if (idx !== -1) fallbackStack.splice(idx, 1);
  };
  try {
    const result = fn();
    if (result && typeof (result as unknown as PromiseLike<unknown>).then === "function") {
      return (result as unknown as Promise<unknown>).finally(pop) as unknown as T;
    }
    pop();
    return result;
  } catch (err) {
    pop();
    throw err;
  }
}

function validRequestId(value: string | null): string | null {
  const trimmed = value?.trim();
  if (!trimmed || trimmed.length > MAX_REQUEST_ID_LENGTH || !VALID_REQUEST_ID.test(trimmed)) return null;
  return trimmed;
}

/** Resolves a request correlation ID from `cf-ray`, `X-Request-Id`, or `crypto.randomUUID()`. */
export function resolveRequestId(request: Request): string {
  return (
    validRequestId(request.headers.get("cf-ray")) ??
    validRequestId(request.headers.get("x-request-id")) ??
    crypto.randomUUID()
  );
}

/** Attaches `X-Request-Id` to a Response, cloning headers when the response headers are immutable. */
export function withRequestIdHeader(response: Response, requestId: string): Response {
  try {
    response.headers.set("X-Request-Id", requestId);
    return response;
  } catch {
    const headers = new Headers(response.headers);
    headers.set("X-Request-Id", requestId);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
}

/** Masks email addresses, bearer tokens, private keys, query strings, and optional literal secrets. */
/** @internal */
export function redactString(input: string, extraSecrets?: readonly string[]): string {
  let out = input
    .replace(PEM_KEY_PATTERN, "[redacted-key]")
    .replace(BEARER_PATTERN, "Bearer [redacted]")
    .replace(QUERY_STRING_PATTERN, "$1?[redacted]")
    .replace(EMAIL_PATTERN, "[address]");
  if (extraSecrets) {
    for (const secret of extraSecrets) {
      if (secret) out = out.replaceAll(secret, "[redacted]");
    }
  }
  return out;
}

function redactValue(value: unknown, seen: WeakSet<object>, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactString(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) return redactValue(errorFields(value), seen, depth + 1);
  if (typeof value !== "object") return String(value);
  if (depth >= 6 || seen.has(value)) return "[circular]";
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, seen, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value)) {
    if (val === undefined) continue;
    out[key] = SENSITIVE_KEY_PATTERN.test(key) ? "[redacted]" : redactValue(val, seen, depth + 1);
  }
  return out;
}

/** Normalizes any thrown value into structured error fields without dropping non-coded `Error` details. */
export function errorFields(err: unknown, extraSecrets?: readonly string[]): ErrorFields {
  if (err instanceof Error) {
    const code = "code" in err && typeof err.code === "string" && err.code ? err.code : undefined;
    const message = err.message ? redactString(err.message, extraSecrets) : undefined;
    return {
      errorName: err.name || "Error",
      ...(code ? { errorCode: code } : {}),
      ...(message ? { errorMessage: message } : {}),
    };
  }
  if (err && typeof err === "object") {
    const obj = err as { name?: unknown; code?: unknown; message?: unknown };
    const errorName = typeof obj.name === "string" && obj.name ? obj.name : "UnknownError";
    const errorCode = typeof obj.code === "string" && obj.code ? obj.code : undefined;
    const errorMessage =
      typeof obj.message === "string" && obj.message ? redactString(obj.message, extraSecrets) : undefined;
    return {
      errorName,
      ...(errorCode ? { errorCode } : {}),
      ...(errorMessage ? { errorMessage } : {}),
    };
  }
  if (err !== undefined && err !== null) {
    return {
      errorName: "UnknownError",
      errorMessage: redactString(String(err), extraSecrets),
    };
  }
  return { errorName: "UnknownError" };
}

function emit(level: LogLevel, event: string, fields?: Record<string, unknown>): void {
  const ctx = getLogContext();
  const seen = new WeakSet<object>();
  const redactedFields = fields ? (redactValue(fields, seen) as Record<string, unknown>) : undefined;
  const entry: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    event,
    worker: ctx.worker ?? DEFAULT_WORKER,
    ...(ctx.requestId ? { requestId: ctx.requestId } : {}),
    ...(ctx.jobId ? { jobId: ctx.jobId } : {}),
    ...redactedFields,
  };
  let line: string;
  try {
    line = JSON.stringify(entry);
  } catch {
    line = JSON.stringify({
      ts: entry.ts,
      level,
      event,
      worker: entry.worker,
      ...(entry.requestId ? { requestId: entry.requestId } : {}),
      ...(entry.jobId ? { jobId: entry.jobId } : {}),
      serializationError: true,
    });
  }
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const log = {
  info: (event: string, fields?: Record<string, unknown>) => emit("info", event, fields),
  warn: (event: string, fields?: Record<string, unknown>) => emit("warn", event, fields),
  error: (event: string, fields?: Record<string, unknown>) => emit("error", event, fields),
};
