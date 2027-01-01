import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { definitions, type DataContext } from "../src/actions/definitions";
import { OWNER_ID } from "../src/lib/auth/users";
import { dataContext } from "../src/lib/data-context";
import { storeBagImageBytes } from "../src/lib/scrape-image";
import { localD1 } from "./helpers/d1";

const TODAY = "2026-12-10";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 8, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);
const JPEG_2 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 8, 0x4a, 0x46, 0x49, 0x46, 0, 2, 0xff, 0xd9]);

let d1: Awaited<ReturnType<typeof localD1>>;

beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(() => d1.reset());
afterEach(() => {
  vi.unstubAllGlobals();
});

function deferredGate<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function stubProductFetch(
  pages: Record<string, { html: string; image: Uint8Array<ArrayBuffer>; gate?: Promise<void> }>,
) {
  const images = new Map<string, { image: Uint8Array<ArrayBuffer>; gate?: Promise<void> }>();
  for (const [pageUrl, entry] of Object.entries(pages)) {
    const imgUrl = `${pageUrl}/photo.jpg`;
    images.set(imgUrl, { image: entry.image, gate: entry.gate });
  }
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const page = pages[url];
    if (page) {
      if (page.gate) await page.gate;
      return new Response(page.html, { status: 200, headers: { "Content-Type": "text/html" } });
    }
    const img = images.get(url);
    if (img) {
      return new Response(img.image, { status: 200, headers: { "Content-Type": "image/jpeg" } });
    }
    return new Response("Not found", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("__DEMO_PREVIEW__", null);
  return fetchMock;
}

function makeCtx(deferred?: Promise<unknown>[]): DataContext {
  const env = { DB: d1.db, BACKUPS: d1.bucket };
  const base = deferred
    ? dataContext(env, OWNER_ID, undefined, (work) => deferred.push(work))
    : dataContext(env, OWNER_ID);
  return { ...base, today: () => TODAY };
}

describe("deferred bag image scraping", () => {
  it("returns immediately on bags.create and bags.update when defer is provided, while scraping completes in background", async () => {
    const createGate = deferredGate();
    const updateGate = deferredGate();
    const urlA = "https://roaster.example/products/lot-a";
    const urlB = "https://roaster.example/products/lot-b";
    stubProductFetch({
      [urlA]: { html: `<meta property="og:image" content="${urlA}/photo.jpg">`, image: JPEG, gate: createGate.promise },
      [urlB]: {
        html: `<meta property="og:image" content="${urlB}/photo.jpg">`,
        image: JPEG_2,
        gate: updateGate.promise,
      },
    });

    const deferred: Promise<unknown>[] = [];
    const ctx = makeCtx(deferred);

    let createSettled = false;
    const created = await definitions.bags.create.handler(
      definitions.bags.create.input.parse({ name: "Lot A", product_url: urlA }),
      ctx,
    );
    expect(created.image_key).toBeNull();
    expect(deferred).toHaveLength(1);
    deferred[0].then(() => {
      createSettled = true;
    });
    // The scrape is still gated and has not blocked create.
    expect(createSettled).toBe(false);

    createGate.resolve();
    await Promise.all(deferred.splice(0));
    expect(createSettled).toBe(true);

    const afterCreate = await definitions.bags.get.handler({ id: created.id }, ctx);
    expect(afterCreate.image_key).toMatch(new RegExp(`^users/${OWNER_ID}/images/bags/${created.id}-`));
    expect(await d1.bucket.get(afterCreate.image_key!)).not.toBeNull();

    // Now update product_url and verify update also returns immediately while scrape runs in background.
    let updateSettled = false;
    const updated = await definitions.bags.update.handler(
      definitions.bags.update.input.parse({ id: created.id, product_url: urlB }),
      ctx,
    );
    expect(updated.image_key).toBe(afterCreate.image_key);
    expect(deferred).toHaveLength(1);
    deferred[0].then(() => {
      updateSettled = true;
    });
    expect(updateSettled).toBe(false);

    updateGate.resolve();
    await Promise.all(deferred.splice(0));
    expect(updateSettled).toBe(true);

    const afterUpdate = await definitions.bags.get.handler({ id: created.id }, ctx);
    expect(afterUpdate.image_key).not.toBe(afterCreate.image_key);
    expect(await d1.bucket.get(afterUpdate.image_key!)).not.toBeNull();
    // Old image was cleaned up after replacement.
    expect(await d1.bucket.get(afterCreate.image_key!)).toBeNull();
  });

  it("swallows errors inside deferred scrapes without unhandled rejections", async () => {
    const deferred: Promise<unknown>[] = [];
    const ctx: DataContext = {
      ...makeCtx(deferred),
      images: {
        ...makeCtx().images,
        scrape: vi.fn(async () => {
          throw new Error("boom");
        }),
      },
    };

    const created = await definitions.bags.create.handler(
      definitions.bags.create.input.parse({ name: "Error bag", product_url: "https://roaster.example/products/err" }),
      ctx,
    );
    expect(created.image_key).toBeNull();
    expect(deferred).toHaveLength(1);
    await expect(deferred[0]).resolves.toBeNull();
  });

  it("does not overwrite a manual photo upload when a slow background scrape finishes late", async () => {
    const gate = deferredGate();
    const urlA = "https://roaster.example/products/slow-manual";
    stubProductFetch({
      [urlA]: { html: `<meta property="og:image" content="${urlA}/photo.jpg">`, image: JPEG, gate: gate.promise },
    });

    const deferred: Promise<unknown>[] = [];
    const ctx = makeCtx(deferred);

    const created = await definitions.bags.create.handler(
      definitions.bags.create.input.parse({ name: "Manual wins", product_url: urlA }),
      ctx,
    );
    expect(deferred).toHaveLength(1);

    // User uploads a manual photo while the background scrape is still in flight.
    const manual = await storeBagImageBytes(d1.bucket, d1.db, OWNER_ID, created.id, JPEG_2.buffer, "image/jpeg", null);
    expect(manual.ok).toBe(true);
    if (!manual.ok) throw new Error(manual.reason);

    // Now the slow background scrape finishes.
    gate.resolve();
    const scrapeResult = await deferred[0];
    expect(scrapeResult).toEqual({ ok: false, reason: "Bag changed while fetching photo." });

    const bag = await definitions.bags.get.handler({ id: created.id }, ctx);
    expect(bag.image_key).toBe(manual.key);

    // Only the manual photo remains in R2; the stale scraped object was deleted.
    const listed = await d1.bucket.list({ prefix: `users/${OWNER_ID}/images/bags/${created.id}-` });
    expect(listed.objects.map((o) => o.key)).toEqual([manual.key]);
  });

  it("does not overwrite when product_url changes while a slow background scrape is in flight", async () => {
    const gateA = deferredGate();
    const gateB = deferredGate();
    const urlA = "https://roaster.example/products/first";
    const urlB = "https://roaster.example/products/second";
    stubProductFetch({
      [urlA]: { html: `<meta property="og:image" content="${urlA}/photo.jpg">`, image: JPEG, gate: gateA.promise },
      [urlB]: { html: `<meta property="og:image" content="${urlB}/photo.jpg">`, image: JPEG_2, gate: gateB.promise },
    });

    const deferred: Promise<unknown>[] = [];
    const ctx = makeCtx(deferred);

    const created = await definitions.bags.create.handler(
      definitions.bags.create.input.parse({ name: "URL changed", product_url: urlA }),
      ctx,
    );
    expect(deferred).toHaveLength(1);

    // User updates product_url before the first scrape finishes.
    await definitions.bags.update.handler(
      definitions.bags.update.input.parse({ id: created.id, product_url: urlB }),
      ctx,
    );
    expect(deferred).toHaveLength(2);

    // Even if scrape B finishes first and scrape A finishes last, B's photo must win.
    gateB.resolve();
    const resB = await deferred[1];
    expect(resB).toMatchObject({ ok: true });

    gateA.resolve();
    const resA = await deferred[0];
    expect(resA).toEqual({ ok: false, reason: "Bag changed while fetching photo." });

    const bag = await definitions.bags.get.handler({ id: created.id }, ctx);
    expect(bag.image_key).toBe((resB as { ok: true; key: string }).key);

    const listed = await d1.bucket.list({ prefix: `users/${OWNER_ID}/images/bags/${created.id}-` });
    expect(listed.objects.map((o) => o.key)).toEqual([bag.image_key]);
  });

  it("keeps bags.refreshImage synchronous and returns { image_key } directly", async () => {
    const url = "https://roaster.example/products/refresh-me";
    stubProductFetch({
      [url]: { html: `<meta property="og:image" content="${url}/photo.jpg">`, image: JPEG },
    });

    const deferred: Promise<unknown>[] = [];
    const ctx = makeCtx(deferred);

    const created = await definitions.bags.create.handler(
      definitions.bags.create.input.parse({ name: "Refresh bag" }),
      ctx,
    );
    await d1.db.prepare("UPDATE bags SET product_url = ? WHERE id = ?").bind(url, created.id).run();

    const refreshed = await definitions.bags.refreshImage.handler({ id: created.id }, ctx);
    expect(refreshed.image_key).toMatch(new RegExp(`^users/${OWNER_ID}/images/bags/${created.id}-`));
    expect(deferred).toHaveLength(0);
  });

  it("awaits scraping and returns image_key on bags.create and bags.update when defer is omitted", async () => {
    const urlA = "https://roaster.example/products/sync-a";
    const urlB = "https://roaster.example/products/sync-b";
    stubProductFetch({
      [urlA]: { html: `<meta property="og:image" content="${urlA}/photo.jpg">`, image: JPEG },
      [urlB]: { html: `<meta property="og:image" content="${urlB}/photo.jpg">`, image: JPEG_2 },
    });

    const ctx = makeCtx();

    const created = await definitions.bags.create.handler(
      definitions.bags.create.input.parse({ name: "Sync Lot A", product_url: urlA }),
      ctx,
    );
    expect(created.image_key).toMatch(new RegExp(`^users/${OWNER_ID}/images/bags/${created.id}-`));
    expect(await d1.bucket.get(created.image_key!)).not.toBeNull();

    const updated = await definitions.bags.update.handler(
      definitions.bags.update.input.parse({ id: created.id, product_url: urlB }),
      ctx,
    );
    expect(updated.image_key).toMatch(new RegExp(`^users/${OWNER_ID}/images/bags/${created.id}-`));
    expect(updated.image_key).not.toBe(created.image_key);
    expect(await d1.bucket.get(updated.image_key!)).not.toBeNull();
    expect(await d1.bucket.get(created.image_key!)).toBeNull();
  });

  it("returns the bag unchanged when non-deferred scraping fails or throws", async () => {
    const ctx: DataContext = {
      ...makeCtx(),
      images: {
        ...makeCtx().images,
        scrape: vi.fn(async () => {
          throw new Error("boom");
        }),
      },
    };

    const created = await definitions.bags.create.handler(
      definitions.bags.create.input.parse({ name: "Sync Error", product_url: "https://roaster.example/products/err" }),
      ctx,
    );
    expect(created.image_key).toBeNull();

    const updated = await definitions.bags.update.handler(
      definitions.bags.update.input.parse({
        id: created.id,
        product_url: "https://roaster.example/products/err-2",
      }),
      ctx,
    );
    expect(updated.image_key).toBeNull();
    expect(updated.image_scrape_error).toBe("Couldn't fetch a photo from the product page.");
  });

  it("skips background scraping on bags.create when skip_image_scrape is true", async () => {
    const url = "https://roaster.example/products/staged-local";
    const fetchMock = stubProductFetch({
      [url]: { html: `<meta property="og:image" content="${url}/photo.jpg">`, image: JPEG },
    });

    const deferred: Promise<unknown>[] = [];
    const ctx = makeCtx(deferred);

    const created = await definitions.bags.create.handler(
      definitions.bags.create.input.parse({ name: "Staged photo bag", product_url: url, skip_image_scrape: true }),
      ctx,
    );
    expect(created.product_url).toBe(url);
    expect(created.image_key).toBeNull();
    expect(created.image_scrape_error).toBeUndefined();
    expect(deferred).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("records image_scrape_error when deferred scraping fails and clears it when refreshImage succeeds", async () => {
    const url = "https://roaster.example/products/missing-img";
    let html = "<html><body>No images here</body></html>";
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const target = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (target === url) return new Response(html, { status: 200, headers: { "Content-Type": "text/html" } });
      if (target === `${url}/photo.jpg`) {
        return new Response(JPEG, { status: 200, headers: { "Content-Type": "image/jpeg" } });
      }
      return new Response("Not found", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("__DEMO_PREVIEW__", null);

    const deferred: Promise<unknown>[] = [];
    const ctx = makeCtx(deferred);

    const created = await definitions.bags.create.handler(
      definitions.bags.create.input.parse({ name: "Missing photo", product_url: url }),
      ctx,
    );
    expect(deferred).toHaveLength(1);
    await Promise.all(deferred.splice(0));

    const failed = await definitions.bags.get.handler({ id: created.id }, ctx);
    expect(failed.image_key).toBeNull();
    expect(failed.image_scrape_error).toBe("No product images found on that page.");

    html = `<meta property="og:image" content="${url}/photo.jpg">`;
    const refreshed = await definitions.bags.refreshImage.handler({ id: created.id }, ctx);
    expect(refreshed.image_key).toMatch(new RegExp(`^users/${OWNER_ID}/images/bags/${created.id}-`));

    const recovered = await definitions.bags.get.handler({ id: created.id }, ctx);
    expect(recovered.image_key).toBe(refreshed.image_key);
    expect(recovered.image_scrape_error).toBeUndefined();
  });

  it("clears image_scrape_error directly inside storeBagImageBytes", async () => {
    const url = "https://roaster.example/products/manual-clears-error";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("<html><body>No images</body></html>", {
            status: 200,
            headers: { "Content-Type": "text/html" },
          }),
      ),
    );
    vi.stubGlobal("__DEMO_PREVIEW__", null);

    const deferred: Promise<unknown>[] = [];
    const ctx = makeCtx(deferred);

    const created = await definitions.bags.create.handler(
      definitions.bags.create.input.parse({ name: "Manual recovery", product_url: url }),
      ctx,
    );
    await Promise.all(deferred.splice(0));

    const failed = await definitions.bags.get.handler({ id: created.id }, ctx);
    expect(failed.image_scrape_error).toBe("No product images found on that page.");

    const uploaded = await storeBagImageBytes(d1.bucket, d1.db, OWNER_ID, created.id, JPEG.buffer, "image/jpeg", null);
    expect(uploaded.ok).toBe(true);

    const afterUpload = await definitions.bags.get.handler({ id: created.id }, ctx);
    expect(afterUpload.image_key).toBe(uploaded.ok ? uploaded.key : null);
    expect(afterUpload.image_scrape_error).toBeUndefined();
  });

  it("clears image_scrape_error via bags.dismissImageError and is idempotent when already null", async () => {
    const url = "https://roaster.example/products/blocked-site";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Forbidden", { status: 403 })),
    );
    vi.stubGlobal("__DEMO_PREVIEW__", null);

    const deferred: Promise<unknown>[] = [];
    const ctx = makeCtx(deferred);

    const created = await definitions.bags.create.handler(
      definitions.bags.create.input.parse({ name: "Blocked roaster", product_url: url }),
      ctx,
    );
    await Promise.all(deferred.splice(0));

    const failed = await definitions.bags.get.handler({ id: created.id }, ctx);
    expect(failed.image_scrape_error).toBeTruthy();

    expect(await definitions.bags.dismissImageError.handler({ id: created.id }, ctx)).toEqual({ ok: true });

    const dismissed = await definitions.bags.get.handler({ id: created.id }, ctx);
    expect(dismissed.image_key).toBeNull();
    expect(dismissed.image_scrape_error).toBeUndefined();

    // Idempotent when already NULL.
    expect(await definitions.bags.dismissImageError.handler({ id: created.id }, ctx)).toEqual({ ok: true });
  });

  it("emits structured error log on deferred scrape throw and structured warn log with kind on non-ok scrape", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const deferred: Promise<unknown>[] = [];
      const throwingCtx: DataContext = {
        ...makeCtx(deferred),
        images: {
          ...makeCtx().images,
          scrape: vi.fn(async () => {
            throw new Error("scrape rate limit D1 blip");
          }),
        },
      };

      const createdErr = await definitions.bags.create.handler(
        definitions.bags.create.input.parse({
          name: "Logged throw",
          product_url: "https://roaster.example/products/throw?secret=1",
        }),
        throwingCtx,
      );
      await expect(deferred[0]).resolves.toBeNull();
      expect(errSpy).toHaveBeenCalledOnce();
      const errEntry = JSON.parse(String(errSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
      expect(errEntry).toMatchObject({
        level: "error",
        event: "bag.image_scrape_error",
        bagId: createdErr.id,
        errorName: "Error",
        errorMessage: "scrape rate limit D1 blip",
      });
      expect(JSON.stringify(errEntry)).not.toContain("secret=1");

      const nonOkDeferred: Promise<unknown>[] = [];
      const nonOkCtx: DataContext = {
        ...makeCtx(nonOkDeferred),
        images: {
          ...makeCtx().images,
          scrape: vi.fn(async () => ({
            ok: false as const,
            kind: "storage_unavailable" as const,
            reason: "Photo storage is temporarily unavailable. Try again.",
          })),
        },
      };

      const createdWarn = await definitions.bags.create.handler(
        definitions.bags.create.input.parse({
          name: "Logged warn",
          product_url: "https://roaster.example/products/warn?token=abc",
        }),
        nonOkCtx,
      );
      await expect(nonOkDeferred[0]).resolves.toMatchObject({ ok: false, kind: "storage_unavailable" });
      expect(warnSpy).toHaveBeenCalledOnce();
      const warnEntry = JSON.parse(String(warnSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
      expect(warnEntry).toMatchObject({
        level: "warn",
        event: "bag.image_scrape_failed",
        bagId: createdWarn.id,
        kind: "storage_unavailable",
        reason: "Photo storage is temporarily unavailable. Try again.",
      });
      expect(JSON.stringify(warnEntry)).not.toContain("token=abc");
    } finally {
      errSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });
});
