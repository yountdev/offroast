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
  await context.setOffline(true);
  await page.goto("/help");
  await page.getByRole("link", { name: "Open demo" }).click();
  await page.getByRole("link", { name: "Board" }).first().click();
  await expect(page.locator("[data-board]")).toBeVisible();
});
