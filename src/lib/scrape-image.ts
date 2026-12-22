export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 8000;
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

const PRIVATE_HOST =
  /^(localhost|.*\.local|.*\.internal|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|0\.0\.0\.0|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|\[?::1\]?|\[?(fc|fd|fe80):.*)$/i;

export function isSafePublicUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname || PRIVATE_HOST.test(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

const unescapeHtml = (s: string) =>
  s.replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">");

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
    type === "Product" || (Array.isArray(type) && type.some((t) => typeof t === "string" && t.toLowerCase() === "product"));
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

const SKIP_IMG = /(?:logo|icon|favicon|sprite|badge|avatar|spinner|placeholder|payment|visa|mastercard|amex|paypal|shop-pay|\.svg(?:\?|$))/i;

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
    } catch {
      continue;
    }
  }
  return out;
}

export function extractImageUrl(html: string, baseUrl: string): string | null {
  return extractImageUrls(html, baseUrl)[0] ?? null;
}

async function shortHash(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest).slice(0, 6)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function fetchWithTimeout(url: string, headers: Record<string, string>): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { headers, redirect: "follow", signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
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

export type ScrapeResult = { ok: true; key: string } | { ok: false; reason: string };

export async function storeBagImageBytes(
  bucket: R2Bucket,
  db: D1Database,
  userId: number,
  bagId: number,
  bytes: ArrayBuffer,
  contentType: string,
  oldKey?: string | null,
): Promise<ScrapeResult> {
  const rawType = contentType.split(";")[0].trim().toLowerCase();
  if (isHeif(bytes, rawType)) return { ok: false, reason: HEIF_REASON };
  const ext = EXT_BY_TYPE[rawType];
  if (!ext) return { ok: false, reason: `Unsupported image type (${rawType || "unknown"}).` };
  if (!bytes.byteLength || bytes.byteLength > MAX_IMAGE_BYTES) {
    return { ok: false, reason: "Image must be under 5 MB." };
  }
  const key = `images/bags/${bagId}-${await shortHash(bytes)}.${ext}`;
  try {
    await bucket.put(key, bytes, { httpMetadata: { contentType: rawType } });
  } catch (err) {
    return { ok: false, reason: `R2 store failed (${err instanceof Error ? err.message : "storage error"}).` };
  }
  await db.prepare("UPDATE bags SET image_key = ?, updated_at = datetime('now') WHERE user_id = ? AND id = ?").bind(key, userId, bagId).run();
  if (oldKey && oldKey !== key) {
    await bucket.delete(oldKey).catch(() => {});
  }
  return { ok: true, key };
}

async function tryShopifyJsonImages(pageUrl: URL): Promise<string[]> {
  if (!/\/products\/[^/]+$/i.test(pageUrl.pathname)) return [];
  try {
    const res = await fetchWithTimeout(`${pageUrl.origin}${pageUrl.pathname}.json`, {
      "User-Agent": USER_AGENT,
      Accept: "application/json",
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { product?: { image?: { src?: string }; images?: { src?: string }[] } };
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
      } catch {
        continue;
      }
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
    const pageRes = await fetchWithTimeout(pageUrl.href, {
      "User-Agent": USER_AGENT,
      Accept: "text/html,application/xhtml+xml,image/*",
      "Accept-Language": "en-US,en;q=0.9",
    });
    const pageType = (pageRes.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (pageRes.ok && EXT_BY_TYPE[pageType]) return { ok: true, urls: [pageUrl.href] };
    if (pageRes.ok) {
      const html = await pageRes.text();
      add(extractImageUrls(html, pageRes.url || pageUrl.href));
    } else {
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
): Promise<ScrapeResult> {
  if (!isSafePublicUrl(imageUrl)) return { ok: false, reason: "Invalid or private image URL." };
  let imgRes: Response;
  try {
    imgRes = await fetchWithTimeout(imageUrl, {
      "User-Agent": USER_AGENT,
      Accept: "image/*",
    });
  } catch (err) {
    return { ok: false, reason: `Couldn't download image (${err instanceof Error ? err.message : "network error"}).` };
  }
  if (!imgRes.ok) return { ok: false, reason: `Image URL returned HTTP ${imgRes.status}.` };
  return storeBagImageBytes(bucket, db, userId, bagId, await imgRes.arrayBuffer(), imgRes.headers.get("content-type") ?? "", oldKey);
}

export async function scrapeAndStoreBagImage(
  bucket: R2Bucket,
  db: D1Database,
  userId: number,
  bagId: number,
  productUrl: string,
  oldKey?: string | null,
): Promise<ScrapeResult> {
  const found = await listProductImageUrls(productUrl);
  if (!found.ok) return found;
  return storeBagImageFromUrl(bucket, db, userId, bagId, found.urls[0], oldKey);
}

export async function removeBagImage(bucket: R2Bucket, db: D1Database, userId: number, bagId: number, oldKey?: string | null) {
  await db.prepare("UPDATE bags SET image_key = NULL, updated_at = datetime('now') WHERE user_id = ? AND id = ?").bind(userId, bagId).run();
  if (oldKey) await bucket.delete(oldKey).catch(() => {});
}

/** Reads a bag's stored image, clearing an image_key whose object is gone so the page stops asking for it. */
export async function readBagImage(bucket: R2Bucket, db: D1Database, userId: number, bagId: number): Promise<R2ObjectBody | null> {
  const row = await db.prepare("SELECT image_key FROM bags WHERE user_id = ? AND id = ?").bind(userId, bagId).first<{ image_key: string | null }>();
  if (!row?.image_key) return null;
  const obj = await bucket.get(row.image_key);
  if (!obj) await db.prepare("UPDATE bags SET image_key = NULL WHERE user_id = ? AND id = ? AND image_key = ?").bind(userId, bagId, row.image_key).run();
  return obj;
}
