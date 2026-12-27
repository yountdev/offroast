import { describe, expect, it } from "vitest";
import { extractImageUrls, isSafePublicUrl } from "../src/lib/scrape-image";

describe("scrape-image", () => {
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
});
