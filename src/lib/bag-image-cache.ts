import { sha256 } from "./auth/crypto";
import { SESSION_COOKIE } from "./auth/sessions";
import { iso } from "./auth/time";
import { deferLogged } from "./defer";
import { errorFields, log } from "./log";
import { isPreview } from "./preview";

const BAG_IMAGE_PATH = /^\/api\/bags\/(\d+)\/image$/;
const IMMUTABLE_PRIVATE = "private, max-age=31536000, immutable";
const IMMUTABLE_EDGE = "public, max-age=31536000, immutable";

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

interface SessionBagRow {
  user_id: number;
  deleting_at: string | null;
  image_key: string | null;
}

/**
 * Fast path for `GET`/`HEAD /api/bags/:id/image`: validates the session cookie and looks up the bag's
 * `image_key` in a single D1 query, then serves the immutable image from Cloudflare's edge cache before
 * falling back to R2. Returns `null` when the request should continue through Astro middleware.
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
  const match = BAG_IMAGE_PATH.exec(url.pathname);
  if (!match) return null;

  const token = readCookie(request.headers.get("Cookie"), SESSION_COOKIE);
  if (!token) return null;

  const id = Number(match[1]);
  const validId = Number.isInteger(id) && id > 0;

  const idHash = await sha256(token);
  const row = await env.DB.prepare(
    `SELECT s.user_id, u.deleting_at, b.image_key
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN bags b ON b.user_id = s.user_id AND b.id = ?3
      WHERE s.id_hash = ?1 AND s.kind = 'cookie' AND s.expires_at > ?2`,
  )
    .bind(idHash, iso(now), validId ? id : -1)
    .first<SessionBagRow>();

  if (!row) {
    const isLocalHost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (isLocalHost && env.RP_ID === "localhost" && "DEV_BYPASS_AUTH" in env && env.DEV_BYPASS_AUTH === "1") {
      return null;
    }
    return new Response("Unauthorized", { status: 401, headers: securityHeaders() });
  }
  if (row.deleting_at) {
    return new Response("This account is being deleted", { status: 403, headers: securityHeaders() });
  }
  if (!validId || !row.image_key) {
    return new Response("Not found", { status: 404, headers: securityHeaders() });
  }

  const ifNoneMatch = request.headers.get("If-None-Match");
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
        "Cache-Control": IMMUTABLE_PRIVATE,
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

  const obj = await env.BACKUPS.get(row.image_key);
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
    return new Response("Not found", { status: 404, headers: securityHeaders() });
  }

  const contentType = obj.httpMetadata?.contentType ?? "image/jpeg";
  const headers = securityHeaders({
    "Content-Type": contentType,
    "Cache-Control": IMMUTABLE_PRIVATE,
    ETag: obj.httpEtag,
  });

  if (etagMatches(ifNoneMatch, obj.httpEtag)) {
    void obj.body.cancel().catch(() => {});
    return new Response(null, { status: 304, headers });
  }
  if (head) {
    void obj.body.cancel().catch(() => {});
    return new Response(null, { status: 200, headers });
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
