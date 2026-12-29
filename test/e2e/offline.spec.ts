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
  await page.goto("/demo");
  await expect(page.getByText("Opening the demo…")).toBeHidden();
  await context.setOffline(true);
  await page.goto("/help");
  await expect(page.getByRole("link", { name: "Open demo" })).toBeVisible();
});
