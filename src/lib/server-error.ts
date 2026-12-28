import { sha256 } from "./auth/crypto";
import { plainPage } from "./plain-page";

const MESSAGE = "Something went wrong. Try again in a moment.";
const REF_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const REF_LENGTH = 4;
const REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

const requestIds = new WeakMap<Request, string>();

const HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'",
};

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);

function validRequestId(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return REQUEST_ID_RE.test(trimmed) ? trimmed : null;
}

/** Returns a stable correlation ID for a request, reusing a valid X-Request-Id or cf-ray header when present. */
export function getRequestId(request: Request): string {
  const existing = requestIds.get(request);
  if (existing) return existing;
  const id =
    validRequestId(request.headers.get("x-request-id")) ??
    validRequestId(request.headers.get("cf-ray")) ??
    crypto.randomUUID();
  requestIds.set(request, id);
  return id;
}

function redactPii(value: string): string {
  return value.replace(EMAIL_RE, "[redacted-email]");
}

/** Hashes a user ID into a 12-character prefix for log correlation, or returns "anon" when absent. */
export async function hashUserId(userId: number | null | undefined): Promise<string> {
  if (userId == null) return "anon";
  try {
    return (await sha256(String(userId))).slice(0, 12);
  } catch {
    return "anon";
  }
}

export interface ServerErrorLogInput {
  event: "server_error" | "api_error";
  requestId: string;
  referenceId?: string;
  method: string;
  pathname: string;
  error: unknown;
  userHash?: string;
}

/** Emits one structured JSON error log entry with PII-redacted message and stack trace. */
export function logServerError(input: ServerErrorLogInput): void {
  const errName = input.error instanceof Error ? input.error.name : "UnknownError";
  const rawMessage = input.error instanceof Error ? input.error.message : String(input.error);
  const rawStack = input.error instanceof Error ? (input.error.stack ?? null) : null;
  const record: Record<string, unknown> = {
    level: "error",
    event: input.event,
    requestId: input.requestId,
    ...(input.referenceId ? { referenceId: input.referenceId } : {}),
    method: input.method,
    pathname: input.pathname,
    errName,
    errMessage: redactPii(rawMessage),
    stack: rawStack ? redactPii(rawStack) : null,
    userHash: input.userHash ?? "anon",
  };
  console.error(JSON.stringify(record));
}

/** Generates a short, non-sensitive reference ID (e.g. OR-7K3M) for correlating server logs with error pages. */
export function generateErrorReference(): string {
  const bytes = new Uint8Array(REF_LENGTH);
  crypto.getRandomValues(bytes);
  let code = "";
  for (const byte of bytes) code += REF_ALPHABET[byte % REF_ALPHABET.length];
  return `OR-${code}`;
}

function safeRetryHref(pathname: string, search: string): string {
  if (pathname === "/500" || !pathname.startsWith("/") || pathname.startsWith("//")) return "";
  return `${pathname}${search}`;
}

export interface ServerErrorOptions {
  requestId?: string;
  userHash?: string;
}

/** Logs an unexpected server failure as structured JSON and returns a shaped 500 response without touching D1 or R2. */
export function serverErrorResponse(
  request: Request,
  error: unknown,
  note = "",
  options: ServerErrorOptions = {},
): Response {
  let pathname = "/";
  let search = "";
  try {
    const url = new URL(request.url);
    pathname = url.pathname;
    search = url.search;
  } catch {
    // Keep safe defaults if the request URL cannot be parsed.
  }

  const requestId = options.requestId ?? getRequestId(request);
  const referenceId = generateErrorReference();
  logServerError({
    event: "server_error",
    requestId,
    referenceId,
    method: request.method,
    pathname,
    error,
    userHash: options.userHash ?? "anon",
  });

  const headers = { ...HEADERS, "X-Request-Id": requestId };
  const init = { status: 500, headers };
  if (pathname === "/_actions" || pathname.startsWith("/_actions/")) {
    return Response.json(
      { type: "AstroActionError", code: "INTERNAL_SERVER_ERROR", message: MESSAGE, status: 500 },
      init,
    );
  }
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return Response.json({ error: { code: "INTERNAL_SERVER_ERROR", message: MESSAGE } }, init);
  }

  const retryHref = safeRetryHref(pathname, search);
  const body =
    "<p>We couldn't load this page right now. Your coffee log is safe. Try again in a moment.</p>" +
    `<nav aria-label="Recovery"><a class="btn" href="${escapeHtml(retryHref)}">Try again</a><a href="/">Go to Off Roast</a><a href="/help">Help</a><a href="/demo">Try the demo</a></nav>` +
    `<p class="ref">Reference: ${referenceId} · Request ID: ${escapeHtml(requestId)}</p>`;

  return new Response(plainPage("Something went wrong", body, note), {
    status: 500,
    headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
  });
}
