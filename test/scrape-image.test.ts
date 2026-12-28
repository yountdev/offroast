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

describe("scrape-image", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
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
});
