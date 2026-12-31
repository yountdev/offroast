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
  errorCause?: ErrorFields;
};

const DEFAULT_WORKER: WorkerName = "offroast";
const MAX_REQUEST_ID_LENGTH = 128;
const MAX_ERROR_CAUSE_DEPTH = 3;
const VALID_REQUEST_ID = /^[A-Za-z0-9._:/-]+$/;

const EMAIL_PATTERN = /[^\s<>"'(),;:@]+@[^\s<>"'(),;:]+/g;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const BASIC_AUTH_PATTERN =
  /\b[Bb][Aa][Ss][Ii][Cc]\s+(?!(?:[a-z]+|[A-Z][a-z]+|[A-Z]+)(?=$|[^A-Za-z0-9+/=]))(?:[A-Za-z0-9+/]{8,}={0,2}|[A-Za-z0-9+/]{6,}={1,2})/g;
const PEM_KEY_PATTERN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const QUERY_STRING_PATTERN = /(https?:\/\/[^\s?#]+|\/[^\s?#]+)\?[^\s#"'<>)]+/g;
const SENSITIVE_KEY_PATTERN =
  /^(authorization|cookie|set-cookie|(?:x[_-]?)?api[_-]?key|private[_-]?key|secret|password|(?:(?:session|bearer|access|refresh|authorization|turnstile)[_-]?)?token)$/i;

let asyncStore: LogContextStore | null = null;

/** Registers an `AsyncLocalStorage`-compatible store for async correlation propagation. */
export function registerLogContextStore(store: LogContextStore): void {
  asyncStore = store;
}

/** Returns the active correlation context (worker, requestId, jobId), if any. */
export function getLogContext(): LogContext {
  return asyncStore?.getStore() ?? {};
}

export function withLogContext<T>(ctx: LogContext, fn: () => T): T {
  return asyncStore ? asyncStore.run({ ...getLogContext(), ...ctx }, fn) : fn();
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

/** Masks email addresses, bearer/basic auth tokens, private keys, query strings, and optional literal secrets. */
/** @internal */
export function redactString(input: string, extraSecrets?: readonly (string | undefined)[]): string {
  let out = input
    .replace(PEM_KEY_PATTERN, "[redacted-key]")
    .replace(BEARER_PATTERN, "Bearer [redacted]")
    .replace(BASIC_AUTH_PATTERN, "Basic [redacted]")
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

function extractErrorCause(
  cause: unknown,
  extraSecrets: readonly (string | undefined)[] | undefined,
  seen: WeakSet<object>,
  depth: number,
): ErrorFields | undefined {
  if (cause === undefined || cause === null || depth >= MAX_ERROR_CAUSE_DEPTH) return undefined;
  if (typeof cause === "object" && seen.has(cause)) return undefined;
  return extractErrorFields(cause, extraSecrets, seen, depth + 1);
}

function extractErrorFields(
  err: unknown,
  extraSecrets: readonly (string | undefined)[] | undefined,
  seen: WeakSet<object>,
  depth: number,
): ErrorFields {
  if (err instanceof Error) {
    seen.add(err);
    const code = "code" in err && typeof err.code === "string" && err.code ? err.code : undefined;
    const message = err.message ? redactString(err.message, extraSecrets) : undefined;
    const errorCause = extractErrorCause(err.cause, extraSecrets, seen, depth);
    return {
      errorName: err.name || "Error",
      ...(code ? { errorCode: code } : {}),
      ...(message ? { errorMessage: message } : {}),
      ...(errorCause ? { errorCause } : {}),
    };
  }
  if (err && typeof err === "object") {
    seen.add(err);
    const obj = err as { name?: unknown; code?: unknown; message?: unknown; cause?: unknown };
    const errorName = typeof obj.name === "string" && obj.name ? obj.name : "UnknownError";
    const errorCode = typeof obj.code === "string" && obj.code ? obj.code : undefined;
    const errorMessage =
      typeof obj.message === "string" && obj.message ? redactString(obj.message, extraSecrets) : undefined;
    const errorCause = extractErrorCause(obj.cause, extraSecrets, seen, depth);
    return {
      errorName,
      ...(errorCode ? { errorCode } : {}),
      ...(errorMessage ? { errorMessage } : {}),
      ...(errorCause ? { errorCause } : {}),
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

/** Normalizes any thrown value into structured error fields without dropping non-coded `Error` details. */
export function errorFields(err: unknown, extraSecrets?: readonly (string | undefined)[]): ErrorFields {
  return extractErrorFields(err, extraSecrets, new WeakSet<object>(), 0);
}

function emit(level: LogLevel, event: string, fields?: Record<string, unknown>): void {
  const ctx = getLogContext();
  const seen = new WeakSet<object>();
  const redactedFields = fields ? (redactValue(fields, seen) as Record<string, unknown>) : undefined;
  const entry: Record<string, unknown> = {
    ...redactedFields,
    ts: new Date().toISOString(),
    level,
    event,
    worker: ctx.worker ?? DEFAULT_WORKER,
    ...(ctx.requestId ? { requestId: ctx.requestId } : {}),
    ...(ctx.jobId ? { jobId: ctx.jobId } : {}),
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

/** Runs an async job, emitting a structured `log.error` with redacted `errorFields` before rethrowing on failure. */
export async function runLoggedJob<T>(
  event: string,
  fn: () => Promise<T>,
  options?: {
    fields?: Record<string, unknown>;
    extraSecrets?: readonly (string | undefined)[];
  },
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    log.error(event, {
      ...options?.fields,
      ...errorFields(error, options?.extraSecrets),
    });
    throw error;
  }
}
