import { getLogContext, log } from "./log";
import { plainPage } from "./plain-page";

const MESSAGE = "Something went wrong. Try again in a moment.";
const REF_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const REF_LENGTH = 4;

const HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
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

/** Logs an unexpected server failure with a reference ID and returns a shaped 500 response without touching D1 or R2. */
export function serverErrorResponse(request: Request, error: unknown, note = ""): Response {
  let pathname = "/";
  let search = "";
  try {
    const url = new URL(request.url);
    pathname = url.pathname;
    search = url.search;
  } catch {
    // Keep safe defaults if the request URL cannot be parsed.
  }

  const referenceId = generateErrorReference();
  const errorName = error instanceof Error ? error.name : "UnknownError";
  log.error("server.error", { referenceId, method: request.method, path: pathname, errorName });

  const requestId = getLogContext().requestId;
  const headers = requestId ? { ...HEADERS, "X-Request-Id": requestId } : HEADERS;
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
    `<p class="ref">Reference: ${referenceId}</p>`;

  return new Response(plainPage("Something went wrong", body, note), {
    status: 500,
    headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
  });
}
