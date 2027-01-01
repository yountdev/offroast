import { sha256 } from "./auth/crypto";
import { bearerToken, SESSION_COOKIE } from "./auth/sessions";
import { iso } from "./auth/time";
import { deferLogged } from "./defer";
import { errorFields, log } from "./log";
import { isPreview } from "./preview";

const BAG_IMAGE_PATH = /^\/api\/bags\/(\d+)\/image$/;
const NATIVE_BAG_IMAGE_PATH = /^\/api\/v1\/bags\/(\d+)\/image$/;
const IMMUTABLE_PRIVATE = "private, max-age=31536000, immutable";
const NATIVE_CACHE_CONTROL = "private, no-cache";
const IMMUTABLE_EDGE = "public, max-age=31536000, immutable";
const WWW_AUTHENTICATE_BEARER = 'Bearer realm="offroast"';

function defaultCache(): Cache | undefined {
  try {
    return (caches as unknown as { default: Cache }).default;
  } catch {
    return undefined;
  }
}

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const raw = part.slice(eq + 1).trim();
    if (!raw) return null;
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

function normalizeEtag(tag: string): string {
  return tag.trim().replace(/^W\//, "");
}

export function etagMatches(ifNoneMatch: string | null, etag: string | null): boolean {
  if (!ifNoneMatch || !etag) return false;
  const target = normalizeEtag(etag);
  for (const part of ifNoneMatch.split(",")) {
    const candidate = part.trim();
    if (candidate === "*" || normalizeEtag(candidate) === target) return true;
  }
  return false;
}

function securityHeaders(extra?: Record<string, string>): Headers {
  const headers = new Headers(extra);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  if (__DEMO_PREVIEW__) headers.set("X-Robots-Tag", "noindex, nofollow");
  if (!headers.has("Cache-Control")) headers.set("Cache-Control", "private, no-store");
  return headers;
}

function nativeError(
  code: "UNAUTHORIZED" | "FORBIDDEN" | "NOT_FOUND",
  message: string,
  status: number,
  head: boolean,
  extra?: Record<string, string>,
): Response {
  const headers = securityHeaders({ "Content-Type": "application/json", ...extra });
  return new Response(head ? null : JSON.stringify({ error: { code, message } }), { status, headers });
}

function hasBody(obj: R2Object): obj is R2ObjectBody {
  return "body" in obj;
}

interface SessionBagRow {
  user_id: number;
  deleting_at: string | null;
  image_key: string | null;
}

/**
 * Fast path for `GET`/`HEAD /api/bags/:id/image` and `/api/v1/bags/:id/image`: validates the
 * cookie or bearer session and looks up the bag's `image_key` in a single D1 query, then serves
 * the image from Cloudflare's edge cache before falling back to R2. Returns `null` when the
 * request should continue through Astro middleware.
 */
export async function serveBagImageFast(
  request: Request,
  env: Env,
  ctx: Pick<ExecutionContext, "waitUntil">,
  now = Date.now(),
): Promise<Response | null> {
  const head = request.method === "HEAD";
  if (request.method !== "GET" && !head) return null;
  if (__DEMO_PREVIEW__ && isPreview(env)) return null;

  const url = new URL(request.url);
  const webMatch = BAG_IMAGE_PATH.exec(url.pathname);
  const nativeMatch = webMatch ? null : NATIVE_BAG_IMAGE_PATH.exec(url.pathname);
  const match = webMatch ?? nativeMatch;
  if (!match) return null;
  const native = nativeMatch !== null;

  const token = native ? bearerToken(request) : readCookie(request.headers.get("Cookie"), SESSION_COOKIE);
  if (!token) {
    return native
      ? nativeError("UNAUTHORIZED", "Sign in again.", 401, head, { "WWW-Authenticate": WWW_AUTHENTICATE_BEARER })
      : null;
  }

  const id = Number(match[1]);
  const validId = Number.isInteger(id) && id > 0;

  const idHash = await sha256(token);
  const row = await env.DB.prepare(
    `SELECT s.user_id, u.deleting_at, b.image_key
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN bags b ON b.user_id = s.user_id AND b.id = ?3
      WHERE s.id_hash = ?1 AND s.kind = ?4 AND s.expires_at > ?2`,
  )
    .bind(idHash, iso(now), validId ? id : -1, native ? "bearer" : "cookie")
    .first<SessionBagRow>();

  if (!row) {
    if (native) {
      return nativeError("UNAUTHORIZED", "Sign in again.", 401, head, { "WWW-Authenticate": WWW_AUTHENTICATE_BEARER });
    }
    const isLocalHost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (isLocalHost && env.RP_ID === "localhost" && "DEV_BYPASS_AUTH" in env && env.DEV_BYPASS_AUTH === "1") {
      return null;
    }
    return new Response("Unauthorized", { status: 401, headers: securityHeaders() });
  }
  if (row.deleting_at) {
    return native
      ? nativeError("FORBIDDEN", "This account is being deleted. Keep it to go on using it.", 403, head)
      : new Response("This account is being deleted", { status: 403, headers: securityHeaders() });
  }
  if (!validId) {
    return native
      ? nativeError("NOT_FOUND", "Not found.", 404, head)
      : new Response("Not found", { status: 404, headers: securityHeaders() });
  }
  if (!row.image_key) {
    return native
      ? nativeError("NOT_FOUND", "This bag has no photo.", 404, head)
      : new Response("Not found", { status: 404, headers: securityHeaders() });
  }

  const ifNoneMatch = request.headers.get("If-None-Match");
  const cacheControl = native ? NATIVE_CACHE_CONTROL : IMMUTABLE_PRIVATE;
  const cache = defaultCache();
  const cacheKey = new Request(`${url.origin}/__bag-image-cache/${encodeURIComponent(row.image_key)}`);

  if (cache) {
    const cached = await Promise.resolve()
      .then(() => cache.match(cacheKey))
      .catch((err) => {
        log.error("bag_image_cache_lookup_failed", { bagId: id, imageKey: row.image_key, ...errorFields(err) });
        return undefined;
      });
    if (cached) {
      const etag = cached.headers.get("ETag");
      const headers = securityHeaders({
        "Content-Type": cached.headers.get("Content-Type") ?? "image/jpeg",
        "Cache-Control": cacheControl,
        ...(etag ? { ETag: etag } : {}),
      });
      if (etagMatches(ifNoneMatch, etag)) {
        void cached.body?.cancel().catch(() => {});
        return new Response(null, { status: 304, headers });
      }
      if (head) void cached.body?.cancel().catch(() => {});
      return new Response(head ? null : cached.body, { status: 200, headers });
    }
  }

  const obj = head
    ? await env.BACKUPS.head(row.image_key)
    : ifNoneMatch
      ? await env.BACKUPS.get(row.image_key, { onlyIf: new Headers({ "if-none-match": ifNoneMatch }) })
      : await env.BACKUPS.get(row.image_key);
  if (!obj) {
    log.warn("bag_image.missing_r2_object", {
      bagId: id,
      imageKey: row.image_key,
      source: "bag_image_cache",
    });
    await env.DB.prepare(
      "UPDATE bags SET image_key = NULL, image_bytes = 0 WHERE user_id = ? AND id = ? AND image_key = ?",
    )
      .bind(row.user_id, id, row.image_key)
      .run();
    return native
      ? nativeError("NOT_FOUND", "This bag has no photo.", 404, head)
      : new Response("Not found", { status: 404, headers: securityHeaders() });
  }

  const contentType = obj.httpMetadata?.contentType ?? "image/jpeg";
  const headers = securityHeaders({
    "Content-Type": contentType,
    "Cache-Control": cacheControl,
    ETag: obj.httpEtag,
  });

  if (head) {
    return new Response(null, { status: etagMatches(ifNoneMatch, obj.httpEtag) ? 304 : 200, headers });
  }
  if (!hasBody(obj)) {
    return new Response(null, { status: 304, headers });
  }
  if (etagMatches(ifNoneMatch, obj.httpEtag)) {
    void obj.body.cancel().catch(() => {});
    return new Response(null, { status: 304, headers });
  }

  const response = new Response(obj.body, { status: 200, headers });
  if (cache) {
    const cacheHeaders = new Headers({
      "Content-Type": contentType,
      "Cache-Control": IMMUTABLE_EDGE,
      ETag: obj.httpEtag,
    });
    const copy = new Response(response.clone().body, { status: 200, headers: cacheHeaders });
    deferLogged(
      (work) => ctx.waitUntil(work),
      "bag_image_cache_write_failed",
      () => cache.put(cacheKey, copy),
      {
        bagId: id,
        imageKey: row.image_key,
      },
    );
  }
  return response;
}
