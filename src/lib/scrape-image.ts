const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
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

function firstJsonLdImage(node: unknown): string | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = firstJsonLdImage(item);
      if (hit) return hit;
    }
    return null;
  }
  const obj = node as Record<string, unknown>;
  const type = obj["@type"];
  const isProduct =
    type === "Product" || (Array.isArray(type) && type.some((t) => typeof t === "string" && t.toLowerCase() === "product"));
  if (isProduct && obj.image) {
    const img = obj.image;
    if (typeof img === "string") return img;
    if (Array.isArray(img)) {
      const first = img[0];
      if (typeof first === "string") return first;
      if (first && typeof first === "object" && typeof (first as { url?: unknown }).url === "string") {
        return (first as { url: string }).url;
      }
    }
    if (typeof img === "object" && typeof (img as { url?: unknown }).url === "string") {
      return (img as { url: string }).url;
    }
  }
  if (obj["@graph"]) return firstJsonLdImage(obj["@graph"]);
  return null;
}

export function extractImageUrl(html: string, baseUrl: string): string | null {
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
      const found = firstJsonLdImage(JSON.parse(match[1]));
      if (found) candidates.push({ priority: 4, url: found });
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

  candidates.sort((a, b) => a.priority - b.priority);
  for (const c of candidates) {
    try {
      const resolved = new URL(c.url, baseUrl).href;
      if (isSafePublicUrl(resolved)) return resolved;
    } catch {
      continue;
    }
  }
  return null;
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

export type ScrapeResult = { ok: true; key: string } | { ok: false; reason: string };

export async function storeBagImageBytes(
  bucket: R2Bucket,
  db: D1Database,
  bagId: number,
  bytes: ArrayBuffer,
  contentType: string,
  oldKey?: string | null,
): Promise<ScrapeResult> {
  const rawType = contentType.split(";")[0].trim().toLowerCase();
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
  await db.prepare("UPDATE bags SET image_key = ?, updated_at = datetime('now') WHERE id = ?").bind(key, bagId).run();
  if (oldKey && oldKey !== key) {
    await bucket.delete(oldKey).catch(() => {});
  }
  return { ok: true, key };
}

async function tryShopifyJsonImage(pageUrl: URL): Promise<string | null> {
  if (!/\/products\/[^/]+$/i.test(pageUrl.pathname)) return null;
  try {
    const res = await fetchWithTimeout(`${pageUrl.origin}${pageUrl.pathname}.json`, {
      "User-Agent": USER_AGENT,
      Accept: "application/json",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { product?: { image?: { src?: string }; images?: { src?: string }[] } };
    const src = data.product?.image?.src ?? data.product?.images?.[0]?.src;
    if (!src) return null;
    const resolved = new URL(src, pageUrl.href).href;
    return isSafePublicUrl(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

export async function scrapeAndStoreBagImage(
  bucket: R2Bucket,
  db: D1Database,
  bagId: number,
  productUrl: string,
  oldKey?: string | null,
): Promise<ScrapeResult> {
  const pageUrl = isSafePublicUrl(productUrl);
  if (!pageUrl) return { ok: false, reason: "Invalid or private URL." };

  let imageUrl: string | null = null;
  let lastError = "No product image found on that page.";

  try {
    const pageRes = await fetchWithTimeout(pageUrl.href, {
      "User-Agent": USER_AGENT,
      Accept: "text/html,application/xhtml+xml,image/*",
      "Accept-Language": "en-US,en;q=0.9",
    });
    const pageType = (pageRes.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (pageRes.ok && EXT_BY_TYPE[pageType]) {
      return storeBagImageBytes(bucket, db, bagId, await pageRes.arrayBuffer(), pageType, oldKey);
    }
    if (pageRes.ok) {
      const html = await pageRes.text();
      imageUrl = extractImageUrl(html, pageRes.url || pageUrl.href);
    } else {
      lastError = `Product page returned HTTP ${pageRes.status}.`;
    }
  } catch (err) {
    lastError = `Couldn't fetch page (${err instanceof Error ? err.message : "network error"}).`;
  }

  if (!imageUrl) {
    imageUrl = await tryShopifyJsonImage(pageUrl);
  }
  if (!imageUrl) return { ok: false, reason: lastError };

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

  return storeBagImageBytes(bucket, db, bagId, await imgRes.arrayBuffer(), imgRes.headers.get("content-type") ?? "", oldKey);
}

export async function removeBagImage(bucket: R2Bucket, db: D1Database, bagId: number, oldKey?: string | null) {
  await db.prepare("UPDATE bags SET image_key = NULL, updated_at = datetime('now') WHERE id = ?").bind(bagId).run();
  if (oldKey) await bucket.delete(oldKey).catch(() => {});
}
