import { expect, test } from "./fixtures";

test.describe("public /demo hydration", () => {
  test("hydrates the interactive demo with strict production CSP and wasm-unsafe-eval", async ({ page }) => {
    const response = await page.goto("/demo");
    expect(response?.status()).toBe(200);

    const csp = response?.headers()["content-security-policy"] ?? "";
    expect(csp).toContain("script-src 'wasm-unsafe-eval'");

    // Wait for sql.js + Svelte 5 hydration to replace the loading placeholder.
    await expect(page.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });
    await expect(page.getByRole("link", { name: "Add bag" }).first()).toBeVisible();

    // Navigate within the hydrated demo SPA to Board and verify sample bags render.
    await page.getByRole("link", { name: "Board" }).first().click();
    await expect(page.locator("[data-board]")).toBeVisible();
    const cardCount = await page.locator("[data-board-card]").count();
    expect(cardCount).toBeGreaterThan(0);
  });

  test("compiles sql-wasm.wasm once on cold boot, skips seed worker on warm boot, and loads Rewind on demand", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const counts = { streaming: 0, buffer: 0, workers: 0 };
      (window as unknown as { __demoPerf: typeof counts }).__demoPerf = counts;
      if (typeof WebAssembly.compileStreaming === "function") {
        const origStreaming = WebAssembly.compileStreaming.bind(WebAssembly);
        WebAssembly.compileStreaming = ((...args: Parameters<typeof WebAssembly.compileStreaming>) => {
          counts.streaming += 1;
          return origStreaming(...args);
        }) as typeof WebAssembly.compileStreaming;
      }
      const origCompile = WebAssembly.compile.bind(WebAssembly);
      WebAssembly.compile = ((...args: Parameters<typeof WebAssembly.compile>) => {
        counts.buffer += 1;
        return origCompile(...args);
      }) as typeof WebAssembly.compile;
      const OrigWorker = window.Worker;
      window.Worker = class extends OrigWorker {
        constructor(scriptURL: string | URL, options?: WorkerOptions) {
          counts.workers += 1;
          super(scriptURL, options);
        }
      };
    });

    const requests: string[] = [];
    page.on("request", (req) => requests.push(new URL(req.url()).pathname));

    // Cold boot: empty IndexedDB
    await page.goto("/demo");
    await expect(page.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });
    await expect(page.locator("main#main-content")).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });
    await expect(page.getByRole("link", { name: "Add bag" }).first()).toBeVisible();

    const coldPerf = await page.evaluate(
      () => (window as unknown as { __demoPerf: { streaming: number; buffer: number; workers: number } }).__demoPerf,
    );
    expect(coldPerf.streaming + coldPerf.buffer).toBe(1);
    expect(coldPerf.workers).toBe(1);
    expect(requests.filter((p) => /sql-wasm.*\.wasm$/.test(p))).toHaveLength(1);
    expect(requests.filter((p) => /seed\.worker.*\.js$/.test(p))).toHaveLength(1);
    expect(requests.filter((p) => /RewindDeck.*\.css$/.test(p))).toHaveLength(0);
    expect(requests.filter((p) => /\/rewind\.[^/]+\.js$/.test(p))).toHaveLength(0);

    // Warm boot: returning visitor with saved IndexedDB snapshot
    requests.length = 0;
    await page.reload();
    await expect(page.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });
    await expect(page.locator("main#main-content")).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });

    const warmPerf = await page.evaluate(
      () => (window as unknown as { __demoPerf: { streaming: number; buffer: number; workers: number } }).__demoPerf,
    );
    expect(warmPerf.streaming + warmPerf.buffer).toBe(1);
    expect(warmPerf.workers).toBe(0);
    expect(requests.filter((p) => /seed\.worker.*\.js$/.test(p))).toHaveLength(0);
    expect(requests.filter((p) => /RewindDeck.*\.css$/.test(p))).toHaveLength(0);

    // On-demand Rewind navigation loads Rewind report JS and RewindDeck CSS
    requests.length = 0;
    await page.goto("/demo#/rewind");
    await expect(page.getByRole("heading", { name: "Off Roast Rewind" })).toBeVisible({ timeout: 15_000 });
    expect(requests.some((p) => /RewindDeck.*\.css$/.test(p))).toBe(true);
    expect(requests.some((p) => /\/rewind\.[^/]+\.js$/.test(p))).toBe(true);
  });

  test("keeps /demo#/orders/77 free of horizontal page overflow at 320x640", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    const response = await page.goto("/demo#/orders/77");
    expect(response?.status()).toBe(200);

    await expect(page.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });

    const table = page.locator("table");
    await expect(table).toBeVisible();

    const actionsHeader = page.getByRole("columnheader", { name: "Actions" });
    await expect(actionsHeader).toBeAttached();

    const metrics = await page.evaluate(() => {
      const tableEl = document.querySelector("table");
      const wrapper = tableEl?.parentElement;
      return {
        docScrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        wrapperScrollWidth: wrapper?.scrollWidth ?? 0,
        wrapperClientWidth: wrapper?.clientWidth ?? 0,
        wrapperPosition: wrapper ? getComputedStyle(wrapper).position : "",
      };
    });

    expect(metrics.docScrollWidth).toBeLessThanOrEqual(metrics.innerWidth);
    expect(metrics.wrapperClientWidth).toBeGreaterThan(0);
    expect(metrics.wrapperScrollWidth).toBeLessThanOrEqual(metrics.wrapperClientWidth);
    expect(metrics.wrapperPosition).toBe("relative");
  });

  test("routes desktop Settings directly to Bags and loads Bags when widening from phone on #/settings", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/demo");
    await expect(page.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });

    const desktopSettings = page.locator("[data-settings-link]");
    await expect(desktopSettings).toHaveAttribute("href", "/demo#/settings/bags");
    await desktopSettings.click();
    await expect(page).toHaveURL(/\/demo#\/settings\/bags$/);
    await expect(page.getByRole("heading", { name: "Bag details" })).toBeVisible();
    await expect(desktopSettings).toHaveAttribute("aria-current", "page");

    // Open #/settings on a phone viewport, then widen to desktop and confirm Bags loads.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/demo#/settings");
    await expect(page.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Bag details" })).toBeHidden();

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page).toHaveURL(/\/demo#\/settings\/bags$/);
    await expect(page.getByRole("heading", { name: "Bag details" })).toBeVisible();
  });
});
