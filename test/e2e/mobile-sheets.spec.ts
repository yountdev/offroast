import { expect, test } from "./fixtures";

async function assertFocusTrapped(page: import("playwright/test").Page, dialogSelector: string, steps = 12) {
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press("Tab");
    const inside = await page.evaluate((sel) => {
      const dialog = document.querySelector(sel);
      return Boolean(dialog && document.activeElement && dialog.contains(document.activeElement));
    }, dialogSelector);
    expect(inside, `Tab step ${i + 1} escaped ${dialogSelector}`).toBe(true);
  }
  await page.keyboard.press("Shift+Tab");
  const insideReverse = await page.evaluate((sel) => {
    const dialog = document.querySelector(sel);
    return Boolean(dialog && document.activeElement && dialog.contains(document.activeElement));
  }, dialogSelector);
  expect(insideReverse, `Shift+Tab escaped ${dialogSelector}`).toBe(true);
}

test.describe("native modal dialog sheets", () => {
  for (const viewport of [
    { width: 375, height: 812 },
    { width: 320, height: 640 },
  ]) {
    test(`#history-filters traps focus as a modal dialog at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto("/demo#/all");
      await expect(page.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });

      const trigger = page.locator('[data-sheet-trigger="history-filters"]');
      await expect(trigger).toBeVisible();
      await trigger.click();

      const dialog = page.getByRole("dialog", { name: "Filters" });
      await expect(dialog).toBeVisible();

      const state = await page.evaluate(() => {
        const el = document.getElementById("history-filters");
        return {
          isDialog: el instanceof HTMLDialogElement,
          isModal: Boolean(el?.matches(":modal")),
          activeInside: Boolean(el && document.activeElement && el.contains(document.activeElement)),
        };
      });
      expect(state).toEqual({ isDialog: true, isModal: true, activeInside: true });

      // Single-key shortcuts stay disabled while modal sheet is open.
      const beforeUrl = page.url();
      await page.keyboard.press("n");
      await page.keyboard.press("/");
      expect(page.url()).toBe(beforeUrl);
      await expect(dialog).toBeVisible();

      // Tab and Shift+Tab stay trapped inside the sheet.
      await assertFocusTrapped(page, "#history-filters");

      // Escape closes and restores focus to trigger.
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();

      // Close button closes and restores focus to trigger.
      await trigger.click();
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Close filters" }).click();
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();

      // Backdrop click closes and restores focus to trigger.
      await trigger.click();
      await expect(dialog).toBeVisible();
      await page.mouse.click(10, 10);
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();

      // Widening past 40rem closes open sheet and renders selects inline.
      await trigger.click();
      await expect(dialog).toBeVisible();
      await page.setViewportSize({ width: 800, height: 812 });
      await expect
        .poll(() =>
          page.evaluate(() => {
            const el = document.getElementById("history-filters") as HTMLDialogElement | null;
            return {
              open: Boolean(el?.open),
              isModal: Boolean(el?.matches(":modal")),
              display: el ? getComputedStyle(el).display : null,
            };
          }),
        )
        .toEqual({ open: false, isModal: false, display: "contents" });
      await expect(page.getByRole("combobox", { name: "State" })).toBeVisible();
    });
  }

  test("#settings-menu opens as a modal dialog on mobile, focuses aria-current, and renders inline above 48rem", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/demo#/settings");
    await expect(page.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });

    const trigger = page.locator('[data-sheet-trigger="settings-menu"]');
    await expect(trigger).toBeVisible();
    await trigger.click();

    const dialog = page.getByRole("dialog", { name: "Settings" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Close settings" })).toBeVisible();

    const initialState = await page.evaluate(() => {
      const el = document.getElementById("settings-menu");
      const current = el?.querySelector('a[aria-current="page"]');
      return {
        isModal: Boolean(el?.matches(":modal")),
        focusedCurrent: Boolean(current && document.activeElement === current),
      };
    });
    expect(initialState).toEqual({ isModal: true, focusedCurrent: true });

    await assertFocusTrapped(page, "#settings-menu");

    // Backdrop click closes and restores focus.
    await page.mouse.click(10, 10);
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();

    // Widening past 48rem closes open sheet and renders inline grid sidebar.
    await trigger.click();
    await expect(dialog).toBeVisible();
    await page.setViewportSize({ width: 900, height: 812 });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const el = document.getElementById("settings-menu") as HTMLDialogElement | null;
          return {
            open: Boolean(el?.open),
            isModal: Boolean(el?.matches(":modal")),
            display: el ? getComputedStyle(el).display : null,
          };
        }),
      )
      .toEqual({ open: false, isModal: false, display: "grid" });
    await expect(page.locator('#settings-menu a[aria-current="page"]')).toBeVisible();
  });

  test("#help-menu opens as a modal dialog on public signed-out Help and renders inline above 64rem", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const res = await page.goto("/help/rest-windows");
    expect(res?.status()).toBe(200);

    const trigger = page.locator('[data-sheet-trigger="help-menu"]');
    await expect(trigger).toBeVisible();
    await trigger.click();

    const dialog = page.getByRole("dialog", { name: "Help topics" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Close help topics" })).toBeVisible();

    const initialState = await page.evaluate(() => {
      const el = document.getElementById("help-menu");
      const current = el?.querySelector('a[aria-current="page"]');
      return {
        isModal: Boolean(el?.matches(":modal")),
        focusedCurrent: Boolean(current && document.activeElement === current),
      };
    });
    expect(initialState).toEqual({ isModal: true, focusedCurrent: true });

    await assertFocusTrapped(page, "#help-menu");

    // Escape closes and restores focus.
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();

    // Widening past 64rem closes open sheet and renders inline grid sidebar.
    await trigger.click();
    await expect(dialog).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const el = document.getElementById("help-menu") as HTMLDialogElement | null;
          return {
            open: Boolean(el?.open),
            isModal: Boolean(el?.matches(":modal")),
            display: el ? getComputedStyle(el).display : null,
          };
        }),
      )
      .toEqual({ open: false, isModal: false, display: "grid" });
    await expect(page.locator('#help-menu a[aria-current="page"]')).toBeVisible();
  });
});
