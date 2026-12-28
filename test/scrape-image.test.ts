import { afterEach, describe, expect, it, vi } from "vitest";
import { readCapped } from "../src/lib/body";
import { extractImageUrls, isSafePublicUrl, listProductImageUrls, storeBagImageFromUrl } from "../src/lib/scrape-image";

function streamResponse(init: ResponseInit, chunk = new Uint8Array([1, 2, 3])) {
  const onCancel = vi.fn();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(chunk);
    },
    cancel: onCancel,
  });
  return { res: new Response(stream, init), onCancel };
}

const SAMPLE_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9]);

function redirectResponse(location: string, status = 302) {
  const cancel = vi.fn();
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("redirect"));
    },
    cancel,
  });
  return { res: new Response(body, { status, headers: { location } }), cancel };
}

function mockBucketAndDb() {
  const bucket = {
    put: vi.fn(async () => {}),
    delete: vi.fn(async () => {}),
  } as unknown as R2Bucket;
  const db = {
    prepare: () => ({
      bind: () => ({
        first: async () => ({ n: 0, value: 1 }),
        run: async () => ({ meta: { changes: 1 } }),
      }),
    }),
  } as unknown as D1Database;
  return { bucket, db };
}

describe("scrape-image", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("extracts og:image, twitter:image, and JSON-LD product images in priority order", () => {
    const html = `
      <html><head>
        <meta name="twitter:image" content="https://cdn.example.com/twitter.jpg" />
        <meta content="/img/bag.webp?v=1&amp;w=800" property="og:image" />
      </head></html>
    `;
    expect(extractImageUrls(html, "https://roaster.example.com/products/suke")[0] ?? null).toBe(
      "https://roaster.example.com/img/bag.webp?v=1&w=800",
    );

    const ldOnly = `
      <script type="application/ld+json">{"@type":"Product","image":["https://cdn.example.com/prod.png"]}</script>
    `;
    expect(extractImageUrls(ldOnly, "https://roaster.example.com/p")[0] ?? null).toBe(
      "https://cdn.example.com/prod.png",
    );
  });

  it("blocks local and private network URLs", () => {
    expect(isSafePublicUrl("https://seycoffee.com/products/lot")).not.toBeNull();
    expect(isSafePublicUrl("http://localhost:4321/a")).toBeNull();
    expect(isSafePublicUrl("http://127.0.0.1/a")).toBeNull();
    expect(isSafePublicUrl("http://192.168.1.5/a")).toBeNull();
    expect(isSafePublicUrl("file:///etc/passwd")).toBeNull();
    for (const url of [
      "http://2130706433/",
      "http://0x7f.1/",
      "http://[::1]/",
      "http://[::ffff:10.0.0.1]/",
      "http://8.8.8.8/",
      "http://intranet/",
      "http://db.internal./",
      "http://shop.com:8080/",
      "http://a:b@shop.com/",
    ])
      expect(isSafePublicUrl(url), url).toBeNull();
  });

  it("cancels response bodies on direct-image and non-OK early returns in listProductImageUrls and tryShopifyJsonImages", async () => {
    const direct = streamResponse({ status: 200, headers: { "Content-Type": "image/jpeg" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => direct.res),
    );
    const directResult = await listProductImageUrls("https://roaster.example.com/photo.jpg");
    expect(directResult).toEqual({ ok: true, urls: ["https://roaster.example.com/photo.jpg"] });
    expect(direct.onCancel).toHaveBeenCalledTimes(1);

    const pageErr = streamResponse({ status: 502, headers: { "Content-Type": "text/html" } });
    const shopifyErr = streamResponse({ status: 404, headers: { "Content-Type": "application/json" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        return url.endsWith(".json") ? shopifyErr.res : pageErr.res;
      }),
    );
    const errResult = await listProductImageUrls("https://roaster.example.com/products/ethiopia");
    expect(errResult).toEqual({ ok: false, reason: "Product page returned HTTP 502." });
    expect(pageErr.onCancel).toHaveBeenCalledTimes(1);
    expect(shopifyErr.onCancel).toHaveBeenCalledTimes(1);
  });

  it("cancels response body on non-OK early return in storeBagImageFromUrl", async () => {
    const imgErr = streamResponse({ status: 403, headers: { "Content-Type": "text/plain" } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => imgErr.res),
    );
    const res = await storeBagImageFromUrl(
      {} as R2Bucket,
      {} as D1Database,
      1,
      1,
      "https://roaster.example.com/photo.jpg",
    );
    expect(res).toEqual({ ok: false, reason: "Image URL returned HTTP 403." });
    expect(imgErr.onCancel).toHaveBeenCalledTimes(1);
  });

  it("cancels response body when Content-Length exceeds cap in readCapped", async () => {
    const oversized = streamResponse({
      status: 200,
      headers: { "Content-Type": "application/octet-stream", "Content-Length": "1024" },
    });
    expect(await readCapped(oversized.res, 128)).toBeNull();
    expect(oversized.onCancel).toHaveBeenCalledTimes(1);
  });

  describe("fetchPublic redirects and SSRF protection", () => {
    it("follows multi-hop public redirects with relative Location headers, manual mode, and body cancellation", async () => {
      const hop1 = redirectResponse("/coffees/step-1", 302);
      const hop2 = redirectResponse("https://cdn.roaster.example/catalog/lot-42/page", 301);
      const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        expect(init?.redirect).toBe("manual");
        const url = String(input);
        if (url === "https://roaster.example/start") return hop1.res;
        if (url === "https://roaster.example/coffees/step-1") return hop2.res;
        if (url === "https://cdn.roaster.example/catalog/lot-42/page") {
          return new Response('<meta property="og:image" content="../img/bag.webp" />', {
            headers: { "Content-Type": "text/html" },
          });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);

      const res = await listProductImageUrls("https://roaster.example/start");

      expect(res).toEqual({
        ok: true,
        urls: ["https://cdn.roaster.example/catalog/img/bag.webp"],
      });
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(hop1.cancel).toHaveBeenCalledTimes(1);
      expect(hop2.cancel).toHaveBeenCalledTimes(1);
    });

    it("follows public redirects in storeBagImageFromUrl and cancels redirect bodies", async () => {
      const hop = redirectResponse("/assets/bag.jpg", 302);
      const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        expect(init?.redirect).toBe("manual");
        const url = String(input);
        if (url === "https://roaster.example/photo") return hop.res;
        if (url === "https://roaster.example/assets/bag.jpg") {
          return new Response(SAMPLE_JPEG, { headers: { "Content-Type": "image/jpeg" } });
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);
      const { bucket, db } = mockBucketAndDb();

      const res = await storeBagImageFromUrl(bucket, db, 1, 7, "https://roaster.example/photo");

      expect(res.ok).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(hop.cancel).toHaveBeenCalledTimes(1);
      expect(bucket.put).toHaveBeenCalledTimes(1);
    });

    it.each([
      "http://127.0.0.1/secret",
      "http://[::1]/secret",
      "http://10.0.0.1/metadata",
      "http://192.168.1.10/admin",
      "http://localhost/admin",
      "http://metadata.internal/latest",
      "http://printer.local/status",
    ])("rejects SSRF redirect to %s without fetching the blocked target", async (blockedTarget) => {
      const hop = redirectResponse(blockedTarget, 302);
      const fetchMock = vi.fn(async () => hop.res);
      vi.stubGlobal("fetch", fetchMock);

      const listRes = await listProductImageUrls("https://roaster.example/coffees/lot");
      expect(listRes.ok).toBe(false);
      if (!listRes.ok) expect(listRes.reason).toContain("redirects somewhere it can't be followed");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(hop.cancel).toHaveBeenCalledTimes(1);

      const hop2 = redirectResponse(blockedTarget, 302);
      fetchMock.mockClear().mockResolvedValueOnce(hop2.res);
      const { bucket, db } = mockBucketAndDb();

      const storeRes = await storeBagImageFromUrl(bucket, db, 1, 7, "https://roaster.example/photo.jpg");
      expect(storeRes.ok).toBe(false);
      if (!storeRes.ok) expect(storeRes.reason).toContain("redirects somewhere it can't be followed");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(hop2.cancel).toHaveBeenCalledTimes(1);
      expect(bucket.put).not.toHaveBeenCalled();
    });

    it("allows 5 redirects and rejects a 6th redirect before issuing another fetch", async () => {
      const cancels5: ReturnType<typeof vi.fn>[] = [];
      const fetch5 = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        const match = /\/hop-(\d+)$/.exec(url);
        const n = match ? Number(match[1]) : 0;
        if (n < 5) {
          const hop = redirectResponse(`/hop-${n + 1}`, 302);
          cancels5.push(hop.cancel);
          return hop.res;
        }
        return new Response('<meta property="og:image" content="https://cdn.roaster.example/bag.jpg" />', {
          headers: { "Content-Type": "text/html" },
        });
      });
      vi.stubGlobal("fetch", fetch5);

      const okRes = await listProductImageUrls("https://roaster.example/hop-0");
      expect(okRes).toEqual({ ok: true, urls: ["https://cdn.roaster.example/bag.jpg"] });
      expect(fetch5).toHaveBeenCalledTimes(6);
      expect(cancels5).toHaveLength(5);
      for (const cancel of cancels5) expect(cancel).toHaveBeenCalledTimes(1);

      const cancels6: ReturnType<typeof vi.fn>[] = [];
      const fetch6 = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        const match = /\/hop-(\d+)$/.exec(url);
        const n = match ? Number(match[1]) : 0;
        const hop = redirectResponse(`/hop-${n + 1}`, 302);
        cancels6.push(hop.cancel);
        return hop.res;
      });
      vi.stubGlobal("fetch", fetch6);

      const failRes = await listProductImageUrls("https://roaster.example/hop-0");
      expect(failRes.ok).toBe(false);
      if (!failRes.ok) expect(failRes.reason).toContain("redirects somewhere it can't be followed");
      expect(fetch6).toHaveBeenCalledTimes(6);
      expect(fetch6.mock.calls.map(([u]) => String(u))).not.toContain("https://roaster.example/hop-6");
      expect(cancels6).toHaveLength(6);
      for (const cancel of cancels6) expect(cancel).toHaveBeenCalledTimes(1);
    });
  });

  describe("tryShopifyJsonImages fallback", () => {
    it("extracts safe, deduplicated URLs and filters private URLs from Shopify product JSON", async () => {
      const fetchMock = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url === "https://shop.example.com/products/washed-gesha") {
          return new Response('<meta property="og:image" content="https://cdn.shop.example/hero.jpg?v=1" />', {
            headers: { "Content-Type": "text/html" },
          });
        }
        if (url === "https://shop.example.com/products/washed-gesha.json") {
          return new Response(
            JSON.stringify({
              product: {
                image: { src: "https://cdn.shop.example/hero.jpg?v=2" },
                images: [
                  { src: "/media/gallery-1.webp" },
                  { src: "http://127.0.0.1/internal.jpg" },
                  { src: "http://metadata.internal/secret.png" },
                  { src: "https://cdn.shop.example/gallery-2.png?w=800" },
                  { src: "https://cdn.shop.example/gallery-2.png?w=1200" },
                ],
              },
            }),
            { headers: { "Content-Type": "application/json" } },
          );
        }
        throw new Error(`Unexpected fetch: ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);

      const res = await listProductImageUrls("https://shop.example.com/products/washed-gesha");

      expect(res).toEqual({
        ok: true,
        urls: [
          "https://cdn.shop.example/hero.jpg?v=1",
          "https://shop.example.com/media/gallery-1.webp",
          "https://cdn.shop.example/gallery-2.png?w=800",
        ],
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("falls back cleanly when the Shopify JSON endpoint returns non-OK, invalid JSON, or a network error", async () => {
      const pageUrl = "https://shop.example.com/products/bourbon";
      const jsonUrl = `${pageUrl}.json`;

      // Non-OK JSON response
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL | Request) => {
          if (String(input) === pageUrl)
            return new Response("<html></html>", { headers: { "Content-Type": "text/html" } });
          if (String(input) === jsonUrl) return new Response("Not found", { status: 404 });
          throw new Error(`Unexpected fetch: ${String(input)}`);
        }),
      );
      expect(await listProductImageUrls(pageUrl)).toEqual({
        ok: false,
        reason: "No product images found on that page.",
      });

      // Invalid JSON body
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL | Request) => {
          if (String(input) === pageUrl)
            return new Response("<html></html>", { headers: { "Content-Type": "text/html" } });
          if (String(input) === jsonUrl)
            return new Response("{not valid json", { headers: { "Content-Type": "application/json" } });
          throw new Error(`Unexpected fetch: ${String(input)}`);
        }),
      );
      expect(await listProductImageUrls(pageUrl)).toEqual({
        ok: false,
        reason: "No product images found on that page.",
      });

      // Network error on JSON fetch
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL | Request) => {
          if (String(input) === pageUrl)
            return new Response("<html></html>", { headers: { "Content-Type": "text/html" } });
          if (String(input) === jsonUrl) throw new TypeError("fetch failed");
          throw new Error(`Unexpected fetch: ${String(input)}`);
        }),
      );
      expect(await listProductImageUrls(pageUrl)).toEqual({
        ok: false,
        reason: "No product images found on that page.",
      });
    });

    it("skips Shopify JSON lookup for non-product paths", async () => {
      const fetchMock = vi.fn(async () => new Response("<html></html>", { headers: { "Content-Type": "text/html" } }));
      vi.stubGlobal("fetch", fetchMock);

      const res = await listProductImageUrls("https://shop.example.com/about");

      expect(res.ok).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});
