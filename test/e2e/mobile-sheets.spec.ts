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

async function getNonIgnoredDialogNodes(page: import("playwright/test").Page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as {
      nodes: Array<{ ignored?: boolean; role?: { value?: string }; name?: { value?: string } }>;
    };
    return nodes
      .filter((node) => !node.ignored && node.role?.value === "dialog")
      .map((node) => ({ role: node.role?.value, name: node.name?.value ?? "" }));
  } finally {
    await cdp.detach();
  }
}

test.describe("native modal dialog sheets", () => {
  test("desktop pages expose zero dialog nodes and zero invalid roles for closed inline sheets", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });

    const helpRes = await page.goto("/help/bags");
    expect(helpRes?.status()).toBe(200);
    await expect(page.locator('#help-menu a[aria-current="page"]')).toBeVisible();
    expect(
      await page.evaluate(() => {
        const el = document.getElementById("help-menu");
        return {
          tagName: el?.tagName ?? null,
          role: el?.getAttribute("role"),
          labelledBy: el?.getAttribute("aria-labelledby"),
          dataLabelledBy: el?.getAttribute("data-sheet-labelledby"),
          dialogCount: document.querySelectorAll("dialog").length,
          genericRoleCount: document.querySelectorAll('[role="generic"]').length,
        };
      }),
    ).toEqual({
      tagName: "DIV",
      role: null,
      labelledBy: null,
      dataLabelledBy: "help-menu-title",
      dialogCount: 0,
      genericRoleCount: 0,
    });
    expect(await getNonIgnoredDialogNodes(page)).toEqual([]);

    await page.goto("/demo#/all");
    await expect(page.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });
    await expect(page.getByRole("combobox", { name: "State" })).toBeVisible();
    expect(
      await page.evaluate(() => {
        const el = document.getElementById("history-filters");
        return {
          tagName: el?.tagName ?? null,
          role: el?.getAttribute("role"),
          labelledBy: el?.getAttribute("aria-labelledby"),
          dataLabelledBy: el?.getAttribute("data-sheet-labelledby"),
          dialogCount: document.querySelectorAll("dialog").length,
          genericRoleCount: document.querySelectorAll('[role="generic"]').length,
        };
      }),
    ).toEqual({
      tagName: "DIV",
      role: null,
      labelledBy: null,
      dataLabelledBy: "history-filters-title",
      dialogCount: 0,
      genericRoleCount: 0,
    });
    expect(await getNonIgnoredDialogNodes(page)).toEqual([]);
  });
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
        const sheet = document.getElementById("history-filters");
        const wrapper = sheet?.closest("dialog[data-mobile-sheet-dialog]") ?? null;
        return {
          sheetTag: sheet?.tagName ?? null,
          sheetRole: sheet?.getAttribute("role"),
          isDialog: wrapper instanceof HTMLDialogElement,
          isModal: Boolean(wrapper?.matches(":modal")),
          wrapperRole: wrapper?.getAttribute("role"),
          labelledBy: wrapper?.getAttribute("aria-labelledby"),
          activeInside: Boolean(wrapper && document.activeElement && wrapper.contains(document.activeElement)),
        };
      });
      expect(state).toEqual({
        sheetTag: "DIV",
        sheetRole: null,
        isDialog: true,
        isModal: true,
        wrapperRole: null,
        labelledBy: "history-filters-title",
        activeInside: true,
      });
      expect(await getNonIgnoredDialogNodes(page)).toEqual([{ role: "dialog", name: "Filters" }]);

      // Single-key shortcuts stay disabled while modal sheet is open.
      const beforeUrl = page.url();
      await page.keyboard.press("n");
      await page.keyboard.press("/");
      expect(page.url()).toBe(beforeUrl);
      await expect(dialog).toBeVisible();

      // Tab and Shift+Tab stay trapped inside the sheet.
      await assertFocusTrapped(page, "dialog[data-mobile-sheet-dialog]");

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
            const el = document.getElementById("history-filters");
            return {
              tagName: el?.tagName ?? null,
              hasDialogWrapper: Boolean(document.querySelector("dialog[data-mobile-sheet-dialog]")),
              role: el?.getAttribute("role"),
              labelledBy: el?.getAttribute("aria-labelledby"),
              display: el ? getComputedStyle(el).display : null,
            };
          }),
        )
        .toEqual({ tagName: "DIV", hasDialogWrapper: false, role: null, labelledBy: null, display: "contents" });
      await expect(page.getByRole("combobox", { name: "State" })).toBeVisible();
      expect(await getNonIgnoredDialogNodes(page)).toEqual([]);
    });
  }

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
      const sheet = document.getElementById("help-menu");
      const wrapper = sheet?.closest("dialog[data-mobile-sheet-dialog]") ?? null;
      const current = sheet?.querySelector('a[aria-current="page"]');
      return {
        sheetTag: sheet?.tagName ?? null,
        isModal: Boolean(wrapper?.matches(":modal")),
        wrapperRole: wrapper?.getAttribute("role"),
        labelledBy: wrapper?.getAttribute("aria-labelledby"),
        focusedCurrent: Boolean(current && document.activeElement === current),
      };
    });
    expect(initialState).toEqual({
      sheetTag: "DIV",
      isModal: true,
      wrapperRole: null,
      labelledBy: "help-menu-title",
      focusedCurrent: true,
    });
    expect(await getNonIgnoredDialogNodes(page)).toEqual([{ role: "dialog", name: "Help topics" }]);

    await assertFocusTrapped(page, "dialog[data-mobile-sheet-dialog]");

    // Escape closes and restores focus.
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect
      .poll(() =>
        page.evaluate(() => {
          const el = document.getElementById("help-menu");
          return {
            hasDialogWrapper: Boolean(document.querySelector("dialog[data-mobile-sheet-dialog]")),
            role: el?.getAttribute("role"),
            labelledBy: el?.getAttribute("aria-labelledby"),
          };
        }),
      )
      .toEqual({ hasDialogWrapper: false, role: null, labelledBy: null });

    // Widening past 64rem closes open sheet and renders inline grid sidebar.
    await trigger.click();
    await expect(dialog).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const el = document.getElementById("help-menu");
          return {
            tagName: el?.tagName ?? null,
            hasDialogWrapper: Boolean(document.querySelector("dialog[data-mobile-sheet-dialog]")),
            role: el?.getAttribute("role"),
            labelledBy: el?.getAttribute("aria-labelledby"),
            display: el ? getComputedStyle(el).display : null,
          };
        }),
      )
      .toEqual({ tagName: "DIV", hasDialogWrapper: false, role: null, labelledBy: null, display: "grid" });
    await expect(page.locator('#help-menu a[aria-current="page"]')).toBeVisible();
    expect(await getNonIgnoredDialogNodes(page)).toEqual([]);
  });
});
