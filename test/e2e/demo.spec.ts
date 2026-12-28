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
});
