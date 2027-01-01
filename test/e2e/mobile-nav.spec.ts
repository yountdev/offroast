import { expect, test } from "./fixtures";

test.describe("mobile TabBar navigation", () => {
  test("highlights the active tab and navigates across Queue, Stats, Add, History, and Settings", async ({
    page,
    seedAuth,
  }) => {
    await seedAuth();

    const tabBar = page.locator("nav[data-tabbar]");

    const assertActiveTab = async (activeName: string, inactiveNames: string[]) => {
      await expect(tabBar).toBeVisible();
      const activeLink = tabBar.getByRole("link", { name: activeName, exact: true });
      await expect(activeLink).toHaveAttribute("aria-current", "page");
      const activeMarkerOpacity = await activeLink
        .locator("[data-nav-marker]")
        .evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity));
      expect(activeMarkerOpacity).toBe(1);

      for (const name of inactiveNames) {
        const link = tabBar.getByRole("link", { name, exact: true });
        await expect(link).not.toHaveAttribute("aria-current", "page");
        const opacity = await link
          .locator("[data-nav-marker]")
          .evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity));
        expect(opacity).toBe(0);
      }
    };

    // 1. Queue (/)
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Queue" })).toBeVisible();
    await assertActiveTab("Queue", ["Stats", "History", "Settings"]);

    // Desktop-only top navigation links (including Board) are hidden on mobile.
    await expect(page.locator("header nav")).toBeHidden();

    // 2. Stats (/stats)
    await tabBar.getByRole("link", { name: "Stats", exact: true }).click();
    await expect(page).toHaveURL(/\/stats$/);
    await expect(page.getByRole("heading", { name: "Stats" })).toBeVisible();
    await assertActiveTab("Stats", ["Queue", "History", "Settings"]);

    // 3. History (/all)
    await tabBar.getByRole("link", { name: "History", exact: true }).click();
    await expect(page).toHaveURL(/\/all$/);
    await expect(page.getByRole("heading", { name: "History" })).toBeVisible();
    await assertActiveTab("History", ["Queue", "Stats", "Settings"]);

    // 4. Settings (/settings)
    await tabBar.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await assertActiveTab("Settings", ["Queue", "Stats", "History"]);

    // 5. Add bag (/add) — navigates cleanly and hides TabBar per hidesTabBar("/add").
    await tabBar.getByRole("link", { name: "Add bag", exact: true }).click();
    await expect(page).toHaveURL(/\/add$/);
    await expect(page.getByRole("heading", { name: "Add a bag" })).toBeVisible();
    await expect(tabBar).toHaveCount(0);
  });
});
