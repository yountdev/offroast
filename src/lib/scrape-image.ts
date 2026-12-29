import { readCapped } from "./body";
import { DbError } from "./db/errors";
import { beforeBagWriteStatements, checkBeforeWrite, LIMITS, type WritePreflightResult } from "./limits";
import { errorFields, log } from "./log";
import { stripPhotoMetadata } from "./photo-metadata";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_PAGE_BYTES = 3 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 8000;
const IMAGE_TIMEOUT_MS = 25_000;
const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const EXT_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/gif": "gif",
};

// Shops have names. IP addresses, single labels and internal suffixes are never a product page.
const PRIVATE_HOST = /^\[|^[\d.]+$|^[^.]+$|\.(?:local|localhost|internal|lan|home|arpa)$/i;

export function isSafePublicUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.port || url.username || url.password)
      return null;
    if (PRIVATE_HOST.test(url.hostname.replace(/\.$/, ""))) return null;
    return url;
  } catch {
    return null;
  }
}

const unescapeHtml = (s: string) =>
  s
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">");

function parseAttrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of tag.matchAll(/([a-zA-Z0-9:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g)) {
    const val = match[2] ?? match[3] ?? match[4] ?? "";
    out[match[1].toLowerCase()] = unescapeHtml(val.trim());
  }
  return out;
}

function collectJsonLdImages(node: unknown, out: string[]) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdImages(item, out);
    return;
  }
  const obj = node as Record<string, unknown>;
  const type = obj["@type"];
  const isProduct =
    type === "Product" ||
    (Array.isArray(type) && type.some((t) => typeof t === "string" && t.toLowerCase() === "product"));
  if (isProduct && obj.image) {
    const imgs = Array.isArray(obj.image) ? obj.image : [obj.image];
    for (const img of imgs) {
      if (typeof img === "string") out.push(img);
      else if (img && typeof img === "object" && typeof (img as { url?: unknown }).url === "string") {
        out.push((img as { url: string }).url);
      }
    }
  }
  if (obj["@graph"]) collectJsonLdImages(obj["@graph"], out);
}

const SKIP_IMG =
  /(?:logo|icon|favicon|sprite|badge|avatar|spinner|placeholder|payment|visa|mastercard|amex|paypal|shop-pay|\.svg(?:\?|$))/i;

function normalizeKey(u: string): string {
  try {
    const parsed = new URL(u);
    return `${parsed.origin}${parsed.pathname}`.toLowerCase();
  } catch {
    return u.toLowerCase();
  }
}

export function extractImageUrls(html: string, baseUrl: string): string[] {
  const candidates: { priority: number; url: string }[] = [];

  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = parseAttrs(match[0]);
    const key = (attrs.property ?? attrs.name ?? "").toLowerCase();
    const content = attrs.content;
    if (!content) continue;
    if (key === "og:image:secure_url") candidates.push({ priority: 1, url: content });
    else if (key === "og:image") candidates.push({ priority: 2, url: content });
    else if (key === "twitter:image" || key === "twitter:image:src") candidates.push({ priority: 3, url: content });
  }

  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const found: string[] = [];
      collectJsonLdImages(JSON.parse(match[1]), found);
      for (const u of found) candidates.push({ priority: 4, url: u });
    } catch {
      // ignore malformed JSON-LD
    }
  }

  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const attrs = parseAttrs(match[0]);
    if (attrs.rel?.toLowerCase() === "image_src" && attrs.href) {
      candidates.push({ priority: 5, url: attrs.href });
    }
  }

  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    const attrs = parseAttrs(match[0]);
    const src = attrs.src ?? attrs["data-src"] ?? attrs["data-lazy-src"];
    if (!src || src.startsWith("data:") || SKIP_IMG.test(src)) continue;
    const w = Number(attrs.width);
    if (Number.isFinite(w) && w > 0 && w < 180) continue;
    candidates.push({ priority: 6, url: src });
  }

  candidates.sort((a, b) => a.priority - b.priority);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of candidates) {
    try {
      const resolved = new URL(c.url, baseUrl).href;
      if (!isSafePublicUrl(resolved)) continue;
      const key = normalizeKey(resolved);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(resolved);
      if (out.length >= 12) break;
    } catch {}
  }
  return out;
}

/** Fetches a public page or photo, checking every redirect the same way as the first address. */
async function fetchPublic(
  raw: string,
  headers: Record<string, string>,
  timeout = TIMEOUT_MS,
): Promise<{ res: Response; url: string }> {
  const signal = AbortSignal.timeout(timeout);
  let url = isSafePublicUrl(raw);
  for (let hops = 0; url && hops <= MAX_REDIRECTS; hops++) {
    const res = await fetch(url.href, { headers, redirect: "manual", signal });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!next) return { res, url: url.href };
    await res.body?.cancel();
    url = isSafePublicUrl(new URL(next, url).href);
  }
  throw new Error("that link redirects somewhere it can't be followed");
}

const HEIF_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis"]);

/** iPhone photos are HEIC, which most browsers can't show, so they are turned away with a clear reason. */
export function isHeif(bytes: ArrayBuffer, contentType = ""): boolean {
  if (/^image\/hei[cf](-sequence)?$/i.test(contentType.split(";")[0].trim())) return true;
  if (bytes.byteLength < 12) return false;
  const head = new Uint8Array(bytes, 0, 12);
  const ascii = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to));
  return ascii(4, 8) === "ftyp" && HEIF_BRANDS.has(ascii(8, 12));
}

export const HEIF_REASON = "HEIC photos aren't supported. Send the photo as JPEG.";

const AVIF_BRANDS = new Set(["avif", "avis"]);
const CONTAINER_BRANDS = new Set(["mif1", "msf1"]);

/** Confirms the first bytes of a photo match its declared MIME type. */
export function matchesImageType(bytes: ArrayBuffer, contentType: string): boolean {
  const type = contentType.split(";")[0].trim().toLowerCase();
  const b = new Uint8Array(bytes);
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  switch (type) {
    case "image/jpeg":
    case "image/jpg":
      return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case "image/png":
      return (
        b.length >= 8 &&
        b[0] === 0x89 &&
        b[1] === 0x50 &&
        b[2] === 0x4e &&
        b[3] === 0x47 &&
        b[4] === 0x0d &&
        b[5] === 0x0a &&
        b[6] === 0x1a &&
        b[7] === 0x0a
      );
    case "image/gif":
      return b.length >= 6 && (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a");
    case "image/webp":
      return b.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
    case "image/avif": {
      if (b.length < 12 || ascii(4, 8) !== "ftyp") return false;
      const major = ascii(8, 12);
      if (AVIF_BRANDS.has(major)) return true;
      if (!CONTAINER_BRANDS.has(major)) return false;
      const boxSize = new DataView(bytes).getUint32(0);
      if (boxSize < 16) return false;
      const end = Math.min(b.length, boxSize, 256);
      for (let i = 16; i + 4 <= end; i += 4) {
        if (AVIF_BRANDS.has(ascii(i, i + 4))) return true;
      }
      return false;
    }
    default:
      return false;
  }
}

export type ScrapeResult =
  | { ok: true; key: string }
  | { ok: false; reason: string; kind?: "invalid" | "unsupported_media_type" | "storage_unavailable" };

function deleteR2Object(bucket: R2Bucket, key: string, context: string): Promise<void> {
  return bucket.delete(key).catch((err) => {
    log.error("r2_delete_failed", { context, ...errorFields(err) });
  });
}

export interface BagImageGuard {
  productUrl: string | null;
  imageKey: string | null;
}

export interface StoreBagImageOptions {
  usedBytes?: number;
  defer?: (work: Promise<unknown>) => void;
}

const imageBytesUsedSql = `(SELECT COALESCE(sum(image_bytes), 0) FROM bags WHERE user_id = ?1 AND id != ?2)
  + (SELECT COALESCE(sum(image_bytes), 0) FROM deleted_bags WHERE user_id = ?1)`;

export const imageBytesUsedQuery = (db: D1Database, userId: number, bagId: number) =>
  db.prepare(`SELECT ${imageBytesUsedSql} AS n`).bind(userId, bagId);

export async function storeBagImageBytes(
  bucket: R2Bucket,
  db: D1Database,
  userId: number,
  bagId: number,
  original: ArrayBuffer,
  contentType: string,
  oldKey?: string | null,
  guard?: BagImageGuard,
  options?: StoreBagImageOptions,
): Promise<ScrapeResult> {
  const rawType = contentType.split(";")[0].trim().toLowerCase();
  if (isHeif(original, rawType)) return { ok: false, kind: "unsupported_media_type", reason: HEIF_REASON };
  const ext = EXT_BY_TYPE[rawType];
  if (!ext) {
    return {
      ok: false,
      kind: "unsupported_media_type",
      reason: `Unsupported image type (${rawType || "unknown"}).`,
    };
  }
  if (!original.byteLength || original.byteLength > MAX_IMAGE_BYTES) {
    return { ok: false, reason: "Image must be under 5 MB." };
  }
  if (!matchesImageType(original, rawType)) {
    return { ok: false, reason: "Image contents don't match its declared type." };
  }
  const bytes = stripPhotoMetadata(original, rawType);
  if (!bytes) {
    return {
      ok: false,
      reason: "Couldn't read that photo's metadata. Upload a valid JPEG, PNG, or WebP photo.",
    };
  }
  const usedBytes = options?.usedBytes ?? (await imageBytesUsedQuery(db, userId, bagId).first<{ n: number }>())!.n;
  if (usedBytes + bytes.byteLength > LIMITS.imageBytes)
    return { ok: false, reason: "You've used all your photo storage. Remove a few photos first." };
  // Random, because a deleted bag keeps its photo for 30 days and its id can go to a new bag.
  const key = `users/${userId}/images/bags/${bagId}-${crypto.randomUUID()}.${ext}`;
  try {
    await bucket.put(key, bytes, { httpMetadata: { contentType: rawType } });
  } catch (err) {
    log.error("r2_store_failed", errorFields(err));
    return {
      ok: false,
      kind: "storage_unavailable",
      reason: "Photo storage is temporarily unavailable. Try again.",
    };
  }
  // Other uploads may have used the remaining space since preflight.
  let updated: D1Result;
  try {
    updated = await db
      .prepare(
        `UPDATE bags SET image_key = ?3, image_bytes = ?4, updated_at = datetime('now')
          WHERE user_id = ?1 AND id = ?2 AND image_key IS ?5
            AND ${imageBytesUsedSql} + ?4 <= ?6${guard ? " AND product_url IS ?7" : ""}`,
      )
      .bind(
        userId,
        bagId,
        key,
        bytes.byteLength,
        guard ? guard.imageKey : (oldKey ?? null),
        LIMITS.imageBytes,
        ...(guard ? [guard.productUrl] : []),
      )
      .run();
  } catch (err) {
    // D1 may have committed before the response was lost. Trash also retains photos.
    try {
      const references = await db
        .prepare(
          `SELECT EXISTS(SELECT 1 FROM bags WHERE user_id = ?1 AND image_key = ?2
                        UNION ALL SELECT 1 FROM deleted_bags WHERE user_id = ?1 AND image_key = ?2) AS n`,
        )
        .bind(userId, key)
        .first<{ n: number }>();
      if (references?.n === 0) await deleteR2Object(bucket, key, "rollback");
    } catch {
      // Preserve the upload and the original write error if verification fails.
    }
    throw err;
  }
  if (!updated.meta.changes) {
    await deleteR2Object(bucket, key, "rollback");
    return {
      ok: false,
      reason: guard ? "Bag changed while fetching photo." : "Bag or available photo storage changed. Try again.",
    };
  }
  if (oldKey && oldKey !== key) {
    const cleanup = deleteR2Object(bucket, oldKey, "replace");
    if (options?.defer) options.defer(cleanup);
    else await cleanup;
  }
  return { ok: true, key };
}

export type UploadBagImageBody =
  | { ok: true; bytes: ArrayBuffer; contentType: string }
  | { ok: false; kind: "bad_request" | "payload_too_large"; reason: string };

export type UploadBagImageResult =
  | { ok: true; key: string }
  | { ok: false; kind: "not_found" }
  | { ok: false; kind: "service_unavailable"; status: 503; code: "SERVICE_UNAVAILABLE"; reason: string }
  | { ok: false; kind: "too_many_requests"; status: 429; code: "TOO_MANY_REQUESTS"; reason: string }
  | { ok: false; kind: "payload_too_large"; status: 413; code: "PAYLOAD_TOO_LARGE"; reason: string }
  | { ok: false; kind: "unsupported_media_type"; status: 415; code: "UNSUPPORTED_MEDIA_TYPE"; reason: string }
  | { ok: false; kind: "bad_request"; status: 400; code: "BAD_REQUEST"; reason: string };

export async function uploadBagImage(
  bucket: R2Bucket,
  db: D1Database,
  userId: number,
  bagId: number,
  readBody: () => Promise<UploadBagImageBody>,
  defer?: (work: Promise<unknown>) => void,
): Promise<UploadBagImageResult> {
  const [bagResult, modeResult, usesResult, usedResult] = await db.batch([
    db.prepare("SELECT image_key, image_scrape_error FROM bags WHERE user_id = ? AND id = ?").bind(userId, bagId),
    ...beforeBagWriteStatements(db, userId, bagId),
    imageBytesUsedQuery(db, userId, bagId),
  ]);

  const row = bagResult.results[0] as { image_key: string | null; image_scrape_error?: string | null } | undefined;
  if (!row) return { ok: false, kind: "not_found" };

  try {
    checkBeforeWrite(modeResult as WritePreflightResult, usesResult as WritePreflightResult);
  } catch (err) {
    if (err instanceof DbError) {
      return err.code === "SERVICE_UNAVAILABLE"
        ? { ok: false, kind: "service_unavailable", status: 503, code: "SERVICE_UNAVAILABLE", reason: err.message }
        : { ok: false, kind: "too_many_requests", status: 429, code: "TOO_MANY_REQUESTS", reason: err.message };
    }
    throw err;
  }

  const body = await readBody();
  if (!body.ok) {
    return body.kind === "payload_too_large"
      ? { ok: false, kind: "payload_too_large", status: 413, code: "PAYLOAD_TOO_LARGE", reason: body.reason }
      : { ok: false, kind: "bad_request", status: 400, code: "BAD_REQUEST", reason: body.reason };
  }

  const usedBytes = Number((usedResult.results[0] as { n: number } | undefined)?.n ?? 0);
  const res = await storeBagImageBytes(
    bucket,
    db,
    userId,
    bagId,
    body.bytes,
    body.contentType,
    row.image_key,
    undefined,
    { usedBytes, defer },
  );
  if (!res.ok) {
    if (res.kind === "storage_unavailable") {
      return { ok: false, kind: "service_unavailable", status: 503, code: "SERVICE_UNAVAILABLE", reason: res.reason };
    }
    if (res.kind === "unsupported_media_type") {
      return {
        ok: false,
        kind: "unsupported_media_type",
        status: 415,
        code: "UNSUPPORTED_MEDIA_TYPE",
        reason: res.reason,
      };
    }
    return { ok: false, kind: "bad_request", status: 400, code: "BAD_REQUEST", reason: res.reason };
  }
  if (row.image_scrape_error) {
    await db
      .prepare("UPDATE bags SET image_scrape_error = NULL WHERE user_id = ? AND id = ?")
      .bind(userId, bagId)
      .run()
      .catch(() => {});
  }
  return { ok: true, key: res.key };
}

async function tryShopifyJsonImages(pageUrl: URL): Promise<string[]> {
  if (!/\/products\/[^/]+$/i.test(pageUrl.pathname)) return [];
  try {
    const { res } = await fetchPublic(`${pageUrl.origin}${pageUrl.pathname}.json`, {
      "User-Agent": USER_AGENT,
      Accept: "application/json",
    });
    if (!res.ok) {
      await res.body?.cancel();
      return [];
    }
    const body = await readCapped(res, MAX_PAGE_BYTES);
    if (!body) return [];
    const data = JSON.parse(new TextDecoder().decode(body)) as {
      product?: { image?: { src?: string }; images?: { src?: string }[] };
    };
    const srcs = [data.product?.image?.src, ...(data.product?.images?.map((i) => i.src) ?? [])].filter(
      (s): s is string => Boolean(s),
    );
    const seen = new Set<string>();
    const out: string[] = [];
    for (const src of srcs) {
      try {
        const resolved = new URL(src, pageUrl.href).href;
        if (!isSafePublicUrl(resolved)) continue;
        const key = normalizeKey(resolved);
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(resolved);
      } catch {}
    }
    return out;
  } catch {
    return [];
  }
}

export async function listProductImageUrls(
  productUrl: string,
): Promise<{ ok: true; urls: string[] } | { ok: false; reason: string }> {
  const pageUrl = isSafePublicUrl(productUrl);
  if (!pageUrl) return { ok: false, reason: "Invalid or private URL." };

  const urls: string[] = [];
  const seen = new Set<string>();
  const add = (list: string[]) => {
    for (const u of list) {
      const k = normalizeKey(u);
      if (seen.has(k)) continue;
      seen.add(k);
      urls.push(u);
      if (urls.length >= 12) break;
    }
  };

  let lastError = "No product images found on that page.";
  try {
    const { res: pageRes, url: finalUrl } = await fetchPublic(pageUrl.href, {
      "User-Agent": USER_AGENT,
      Accept: "text/html,application/xhtml+xml,image/*",
      "Accept-Language": "en-US,en;q=0.9",
    });
    const pageType = (pageRes.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (pageRes.ok && EXT_BY_TYPE[pageType]) {
      await pageRes.body?.cancel();
      return { ok: true, urls: [pageUrl.href] };
    }
    if (pageRes.ok) {
      const body = await readCapped(pageRes, MAX_PAGE_BYTES);
      if (body) add(extractImageUrls(new TextDecoder().decode(body), finalUrl));
      else lastError = "That page is too big to read.";
    } else {
      await pageRes.body?.cancel();
      lastError = `Product page returned HTTP ${pageRes.status}.`;
    }
  } catch (err) {
    lastError = `Couldn't fetch page (${err instanceof Error ? err.message : "network error"}).`;
  }

  if (urls.length < 2) {
    add(await tryShopifyJsonImages(pageUrl));
  }
  return urls.length ? { ok: true, urls } : { ok: false, reason: lastError };
}

export async function storeBagImageFromUrl(
  bucket: R2Bucket,
  db: D1Database,
  userId: number,
  bagId: number,
  imageUrl: string,
  oldKey?: string | null,
  guard?: BagImageGuard,
  options?: StoreBagImageOptions,
): Promise<ScrapeResult> {
  if (!isSafePublicUrl(imageUrl)) return { ok: false, reason: "Invalid or private image URL." };
  let imgRes: Response;
  let bytes: ArrayBuffer | null;
  try {
    ({ res: imgRes } = await fetchPublic(imageUrl, { "User-Agent": USER_AGENT, Accept: "image/*" }, IMAGE_TIMEOUT_MS));
    if (!imgRes.ok) {
      await imgRes.body?.cancel();
      return { ok: false, reason: `Image URL returned HTTP ${imgRes.status}.` };
    }
    bytes = await readCapped(imgRes, MAX_IMAGE_BYTES);
  } catch (err) {
    return { ok: false, reason: `Couldn't download image (${err instanceof Error ? err.message : "network error"}).` };
  }
  if (!bytes) return { ok: false, reason: "Image must be under 5 MB." };
  return storeBagImageBytes(
    bucket,
    db,
    userId,
    bagId,
    bytes,
    imgRes.headers.get("content-type") ?? "",
    oldKey,
    guard,
    options,
  );
}

export async function scrapeAndStoreBagImage(
  bucket: R2Bucket,
  db: D1Database,
  userId: number,
  bagId: number,
  productUrl: string,
  oldKey?: string | null,
  guard?: BagImageGuard,
  options?: StoreBagImageOptions,
): Promise<ScrapeResult> {
  const found = await listProductImageUrls(productUrl);
  if (!found.ok) return found;
  return storeBagImageFromUrl(bucket, db, userId, bagId, found.urls[0], oldKey, guard, options);
}

export async function removeBagImage(
  bucket: R2Bucket,
  db: D1Database,
  userId: number,
  bagId: number,
  oldKey?: string | null,
) {
  await db
    .prepare(
      "UPDATE bags SET image_key = NULL, image_bytes = 0, updated_at = datetime('now') WHERE user_id = ? AND id = ?",
    )
    .bind(userId, bagId)
    .run();
  if (oldKey) await deleteR2Object(bucket, oldKey, "remove");
}

/** Reads a bag's stored image, clearing an image_key whose object is gone so the page stops asking for it. */
export function readBagImage(
  bucket: R2Bucket,
  db: D1Database,
  userId: number,
  bagId: number,
): Promise<R2ObjectBody | null>;
export function readBagImage(
  bucket: R2Bucket,
  db: D1Database,
  userId: number,
  bagId: number,
  onlyIf: R2Conditional | Headers | undefined,
): Promise<R2ObjectBody | R2Object | null>;
export async function readBagImage(
  bucket: R2Bucket,
  db: D1Database,
  userId: number,
  bagId: number,
  onlyIf?: R2Conditional | Headers,
): Promise<R2ObjectBody | R2Object | null> {
  const row = await db
    .prepare("SELECT image_key FROM bags WHERE user_id = ? AND id = ?")
    .bind(userId, bagId)
    .first<{ image_key: string | null }>();
  if (!row?.image_key) return null;
  const obj = onlyIf ? await bucket.get(row.image_key, { onlyIf }) : await bucket.get(row.image_key);
  if (!obj)
    await db
      .prepare("UPDATE bags SET image_key = NULL, image_bytes = 0 WHERE user_id = ? AND id = ? AND image_key = ?")
      .bind(userId, bagId, row.image_key)
      .run();
  return obj;
}
