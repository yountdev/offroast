import { expect, test } from "./fixtures";

test("offline navigation offers the demo only after a visit", async ({ page, context }) => {
  await page.goto("/login");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  await page.goto("/demo");
  await expect(page.getByRole("heading", { name: "You’re offline" })).toBeVisible();
  await expect(page.getByText("Open demo")).toBeHidden();

  await context.setOffline(false);
  await page.addInitScript(() => {
    window.addEventListener("demo-warm-assets", (event) => {
      if ((event as CustomEvent).detail?.complete) document.documentElement.dataset.warmed = "true";
    });
  });
  await page.goto("/demo");
  await page.waitForSelector("html[data-warmed]");
  await expect(page.getByText("Opening the demo…")).toBeHidden();

  const { mainThreadJs, cachedStaticUrls } = await page.evaluate(async () => {
    const js = performance
      .getEntriesByType("resource")
      .map((entry) => new URL(entry.name).pathname)
      .filter((pathname) => pathname.startsWith("/_astro/") && pathname.endsWith(".js"));
    const buildCacheName = (await caches.keys()).find((name) => name.startsWith("offroast-build-"));
    const cache = buildCacheName ? await caches.open(buildCacheName) : null;
    const keys = cache ? (await cache.keys()).map((req) => new URL(req.url).pathname) : [];
    return { mainThreadJs: [...new Set(js)], cachedStaticUrls: keys };
  });
  expect(mainThreadJs.some((p) => /\/(?:zod|definitions|Board)\./.test(p))).toBe(false);
  expect(cachedStaticUrls.some((p) => /\/Board\..+\.js$/.test(p))).toBe(true);
  expect(cachedStaticUrls.some((p) => /\/zod\..+\.js$/.test(p))).toBe(true);

  await context.setOffline(true);
  await page.goto("/help");
  await page.getByRole("link", { name: "Open demo" }).click();
  await page.getByRole("link", { name: "Board" }).first().click();
  await expect(page.locator("[data-board]")).toBeVisible();
});
