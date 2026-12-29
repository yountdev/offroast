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
      };
    });

    expect(metrics.docScrollWidth).toBeLessThanOrEqual(metrics.innerWidth);
    expect(metrics.wrapperScrollWidth).toBeGreaterThan(metrics.wrapperClientWidth);
  });
});
