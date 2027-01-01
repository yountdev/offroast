import { getLogContext, log, resolveRequestId } from "./log";
import { sha256 } from "./auth/crypto";
import { plainPage } from "./plain-page";

export const SERVER_ERROR_MESSAGE = "Something went wrong. Try again in a moment.";
const REF_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const REF_LENGTH = 4;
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

export function getRequestId(request: Request): string {
  return getLogContext().requestId ?? resolveRequestId(request);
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
  event: "server.error" | "api.error";
  requestId: string;
  referenceId?: string;
  method: string;
  pathname: string;
  error: unknown;
  userHash?: string;
}

export function logServerError({ event, error, pathname, ...fields }: ServerErrorLogInput): void {
  log.error(event, { ...fields, path: pathname, errorName: error instanceof Error ? error.name : "UnknownError" });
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
    event: "server.error",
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
      { type: "AstroActionError", code: "INTERNAL_SERVER_ERROR", message: SERVER_ERROR_MESSAGE, status: 500 },
      init,
    );
  }
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return Response.json({ error: { code: "INTERNAL_SERVER_ERROR", message: SERVER_ERROR_MESSAGE } }, init);
  }

  const retryHref = safeRetryHref(pathname, search);
  const body =
    "<p>We couldn't load this page right now. Your coffee log is safe. Try again in a moment.</p>" +
    `<nav aria-label="Recovery"><a class="btn" href="${escapeHtml(retryHref)}">Try again</a><a href="/">Go to Off Roast</a><a href="/help">Help</a><a href="/demo">Try the demo</a></nav>` +
    `<p class="ref">Reference: ${referenceId}</p>`;

  return new Response(plainPage("Something went wrong", body, note), {
    status: 500,
    headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
  });
}
