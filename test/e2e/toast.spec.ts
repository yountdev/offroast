import { expect, test } from "./fixtures";

function overlapArea(
  a: { left: number; right: number; top: number; bottom: number },
  b: { left: number; right: number; top: number; bottom: number },
): number {
  const x = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const y = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return x * y;
}

test.describe("undo toast duration, route dismissal, and form clearance", () => {
  test("bounds undo toast duration, keeps it on Queue filter tabs, dismisses on route change, and clears [data-form-actions] in Astro mode", async ({
    page,
    worker,
    seedAuth,
  }) => {
    const { userId } = await seedAuth();
    const { meta } = await worker.db
      .prepare(
        `INSERT INTO bags (user_id, name, roast_date, amount_g, state)
         VALUES (?, 'Las Flores Sidra', '2026-12-10', 250, 'frozen')`,
      )
      .bind(userId)
      .run();
    const bagId = Number(meta.last_row_id);
    await worker.db
      .prepare("INSERT INTO freezes (user_id, bag_id, started_on, state_before) VALUES (?, ?, '2026-12-18', 'sealed')")
      .bind(userId, bagId)
      .run();

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Queue" })).toBeVisible();

    // Open bag menu and thaw the frozen bag.
    await page.getByRole("button", { name: /^Actions for Las Flores Sidra/ }).click();
    await page.getByRole("menuitem", { name: "Thaw" }).click();

    const toast = page.locator("[data-toast]");
    await expect(toast).toBeVisible();
    await expect(toast.locator("[data-toast-action]")).toHaveText("Undo");
    expect(await toast.evaluate((el) => el.classList.contains("offroast-toast-persistent"))).toBe(false);
    expect(await toast.evaluate((el) => el.style.getPropertyValue("--toast-duration"))).toBe("8000ms");

    // Query-only filter tab update on Queue keeps the active toast intact.
    await page.locator("[data-queue-tabs] a", { hasText: "Sealed" }).click();
    await expect(page).toHaveURL(/\/\?view=sealed$/);
    await expect(toast).toBeVisible();

    // Navigating from Queue to Add Bag clears the prior undo toast immediately.
    await page.getByRole("link", { name: "Add bag" }).first().click();
    await expect(page).toHaveURL(/\/add$/);
    await expect(page.getByRole("heading", { name: "Add a bag" })).toBeVisible();
    await expect(page.locator("[data-toast]")).toHaveCount(0);

    // Verify 0px overlap between a form toast and [data-form-actions] at desktop 1440x900 and mobile 390x844.
    for (const [label, viewport] of [
      ["desktop", { width: 1440, height: 900 }],
      ["mobile", { width: 390, height: 844 }],
    ] as const) {
      await page.setViewportSize(viewport);
      for (const routePath of ["/add", `/bags/${bagId}/edit`]) {
        await page.goto(routePath);
        await expect(page.locator("[data-form-actions]")).toBeVisible();
        // Inject a toast via the live host list to verify CSS positioning above [data-form-actions].
        await page.evaluate(() => {
          const list = document.querySelector("[data-toast-list]");
          if (!list) return;
          const li = document.createElement("li");
          li.className = "offroast-toast offroast-toast-error";
          li.setAttribute("data-toast", "");
          li.innerHTML =
            '<div data-toast-content><div data-toast-title class="offroast-toast-title">Error</div><div data-toast-description class="offroast-toast-description">Couldn’t save this bag. Try again.</div></div>';
          list.replaceChildren(li);
        });
        const rects = await page.evaluate(() => {
          const t = document.querySelector("[data-toast]")!.getBoundingClientRect();
          const bar = document.querySelector("[data-form-actions]")!.getBoundingClientRect();
          return {
            toast: { left: t.left, right: t.right, top: t.top, bottom: t.bottom },
            bar: { left: bar.left, right: bar.right, top: bar.top, bottom: bar.bottom },
          };
        });
        expect(overlapArea(rects.toast, rects.bar), `${label} ${routePath} overlap`).toBe(0);
        expect(rects.toast.bottom, `${label} ${routePath} toast sits above form bar`).toBeLessThanOrEqual(
          rects.bar.top,
        );
      }
    }
  });

  test("dismisses prior undo toast on demo SPA route changes", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/demo");
    await expect(page.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });
    await expect(page.locator("main#main-content")).toHaveAttribute("aria-busy", "false", { timeout: 15_000 });

    // Switch to Frozen tab on Queue and thaw the first frozen bag.
    const frozenTab = page.locator("[data-queue-tabs] a", { hasText: "Frozen" });
    await frozenTab.click();
    await expect(frozenTab).toHaveAttribute("aria-current", "page");
    const firstMenu = page.locator("[data-bag-menu-button]").first();
    await expect(firstMenu).toBeVisible();
    // Any scroll closes a bag menu, and a scroll event arrives a frame after the scroll. Settle it
    // before opening, or the click's own scrolling can close the menu it just opened.
    await firstMenu.evaluate(async (el) => {
      el.scrollIntoView({ block: "center", behavior: "instant" });
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    await firstMenu.click();
    await page.getByRole("menuitem", { name: "Thaw" }).click();

    const toast = page.locator("[data-toast]");
    await expect(toast).toBeVisible();
    expect(await toast.evaluate((el) => el.classList.contains("offroast-toast-persistent"))).toBe(false);
    expect(await toast.evaluate((el) => el.style.getPropertyValue("--toast-duration"))).toBe("8000ms");

    // Navigate to Add Bag in the demo SPA -> prior undo toast clears immediately.
    await page.getByRole("link", { name: "Add bag" }).first().click();
    await expect(page.getByRole("heading", { name: "Add a bag" })).toBeVisible();
    await expect(page.locator("[data-toast]")).toHaveCount(0);
  });
});
