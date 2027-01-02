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

  test("renders Rewind cover card with sunken surface tokens in dark mode and dark ink cover in light mode", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/demo#/rewind");
    await expect(page.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });
    await expect(page.getByRole("heading", { name: "Off Roast Rewind" })).toBeVisible({ timeout: 15_000 });

    const cover = page.locator("article.rewind-cover");
    await expect(cover).toBeVisible();

    const darkColors = await cover.evaluate((el) => {
      const card = getComputedStyle(el);
      const heading = getComputedStyle(el.querySelector("h2")!);
      const subtitle = getComputedStyle(el.querySelector("p")!);
      const dl = getComputedStyle(el.querySelector("dl")!);
      const dt = getComputedStyle(el.querySelector("dt")!);
      const dd = getComputedStyle(el.querySelector("dd")!);
      return {
        bg: card.backgroundColor,
        border: card.borderTopColor,
        color: card.color,
        heading: heading.color,
        subtitle: subtitle.color,
        dlBorder: dl.borderTopColor,
        dt: dt.color,
        dd: dd.color,
      };
    });

    expect(darkColors.bg).toBe("rgb(35, 33, 30)");
    expect(darkColors.border).toBe("rgb(52, 49, 44)");
    expect(darkColors.color).toBe("rgb(241, 238, 233)");
    expect(darkColors.heading).toBe("rgb(241, 238, 233)");
    expect(darkColors.subtitle).toBe("rgb(182, 176, 166)");
    expect(darkColors.dlBorder).toBe("rgb(52, 49, 44)");
    expect(darkColors.dt).toBe("rgb(182, 176, 166)");
    expect(darkColors.dd).toBe("rgb(241, 238, 233)");

    // All cards mode keeps the dark sunken cover while other slides remain on --color-surface.
    await page.getByRole("switch", { name: "All cards" }).click();
    await expect(cover).toHaveCSS("background-color", "rgb(35, 33, 30)");
    await expect(page.locator("article.rewind-card").nth(1)).toHaveCSS("background-color", "rgb(24, 23, 21)");

    // Light mode preserves the dark ink cover card with white text.
    await page.emulateMedia({ colorScheme: "light" });
    await expect(cover).toHaveCSS("background-color", "rgb(20, 18, 15)");
    await expect(cover).toHaveCSS("border-top-color", "rgb(20, 18, 15)");
    await expect(cover).toHaveCSS("color", "rgb(255, 255, 255)");
    await expect(cover.locator("h2")).toHaveCSS("color", "rgb(255, 255, 255)");
  });

  test("keeps keyboard focus outlines inset and unclipped on phone /demo#/settings rows", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/demo#/settings");
    await expect(page.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });

    const nav = page.locator('nav[aria-label="Settings"]');
    await expect(nav).toBeVisible();

    const links = nav.locator("a");
    const count = await links.count();
    expect(count).toBeGreaterThanOrEqual(8);

    // Move keyboard focus into the Settings nav by tabbing from the top of the document.
    await page.keyboard.press("Tab");
    const seen = new Set<string>();
    for (let step = 0; step < 40 && seen.size < count; step += 1) {
      const info = await page.evaluate(() => {
        const el = document.activeElement;
        if (!(el instanceof HTMLAnchorElement)) return null;
        const settingsNav = document.querySelector('nav[aria-label="Settings"]');
        if (!settingsNav?.contains(el)) return null;
        const group = el.closest('[role="group"]');
        if (!(group instanceof HTMLElement)) return null;

        const style = getComputedStyle(el);
        const groupStyle = getComputedStyle(group);
        const rect = el.getBoundingClientRect();
        const groupRect = group.getBoundingClientRect();
        const outlineWidth = Number.parseFloat(style.outlineWidth);
        const outlineOffset = Number.parseFloat(style.outlineOffset);
        const outerExtent = outlineOffset + outlineWidth;

        // Clipping box of overflow-hidden is the group's padding box (inside its border).
        const clipLeft = groupRect.left + Number.parseFloat(groupStyle.borderLeftWidth);
        const clipRight = groupRect.right - Number.parseFloat(groupStyle.borderRightWidth);
        const clipTop = groupRect.top + Number.parseFloat(groupStyle.borderTopWidth);
        const clipBottom = groupRect.bottom - Number.parseFloat(groupStyle.borderBottomWidth);

        return {
          text: el.textContent?.trim() ?? "",
          matchesFocusVisible: el.matches(":focus-visible"),
          outlineStyle: style.outlineStyle,
          outlineWidth,
          outlineOffset,
          isFirst: el.matches(":first-child"),
          isLast: el.matches(":last-child"),
          radii: {
            tl: style.borderTopLeftRadius,
            tr: style.borderTopRightRadius,
            br: style.borderBottomRightRadius,
            bl: style.borderBottomLeftRadius,
          },
          outlineBox: {
            left: rect.left - outerExtent,
            right: rect.right + outerExtent,
            top: rect.top - outerExtent,
            bottom: rect.bottom + outerExtent,
          },
          clipBox: {
            left: clipLeft,
            right: clipRight,
            top: clipTop,
            bottom: clipBottom,
          },
        };
      });

      if (info) {
        seen.add(info.text);
        expect(info.matchesFocusVisible, `link "${info.text}" should match :focus-visible`).toBe(true);
        expect(info.outlineStyle, `link "${info.text}" outline style`).toBe("solid");
        expect(info.outlineWidth, `link "${info.text}" outline width`).toBe(2);
        expect(info.outlineOffset, `link "${info.text}" outline offset`).toBe(-2);

        const tolerance = 0.5;
        expect(info.outlineBox.left, `link "${info.text}" left edge`).toBeGreaterThanOrEqual(
          info.clipBox.left - tolerance,
        );
        expect(info.outlineBox.right, `link "${info.text}" right edge`).toBeLessThanOrEqual(
          info.clipBox.right + tolerance,
        );
        expect(info.outlineBox.top, `link "${info.text}" top edge`).toBeGreaterThanOrEqual(
          info.clipBox.top - tolerance,
        );
        expect(info.outlineBox.bottom, `link "${info.text}" bottom edge`).toBeLessThanOrEqual(
          info.clipBox.bottom + tolerance,
        );

        const expectedTopRadius = info.isFirst ? "5px" : "0px";
        const expectedBottomRadius = info.isLast ? "5px" : "0px";
        expect(info.radii.tl, `link "${info.text}" top-left radius`).toBe(expectedTopRadius);
        expect(info.radii.tr, `link "${info.text}" top-right radius`).toBe(expectedTopRadius);
        expect(info.radii.br, `link "${info.text}" bottom-right radius`).toBe(expectedBottomRadius);
        expect(info.radii.bl, `link "${info.text}" bottom-left radius`).toBe(expectedBottomRadius);
      }

      if (seen.size < count) {
        await page.keyboard.press("Tab");
      }
    }

    expect(seen.size).toBe(count);

    // Desktop viewports (>= 768px) keep the outward 2px focus outline.
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page).toHaveURL(/\/demo#\/settings\/bags$/);
    const firstDesktopLink = nav.locator("a").first();
    await firstDesktopLink.focus();
    await expect(firstDesktopLink).toHaveCSS("outline-offset", "2px");
  });

  test("returns focus to the actions button after cancelling a subscription edit on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/demo#/settings/prices");
    await expect(page.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });

    const actions = page.locator("[data-sub-menu]").first();
    await actions.click();
    await page.getByRole("dialog").getByRole("button", { name: "Edit" }).click();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();

    await expect(actions).toBeFocused();
  });

  test("edits tasting notes inline on a demo bag detail page", async ({ page }) => {
    await page.goto("/demo#/bags/1");
    await expect(page.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });
    await expect(page.getByRole("heading", { name: "Coffee", exact: true })).toBeVisible();

    const trigger = page.locator("[data-tasting-notes-trigger]");
    await trigger.click();

    const combobox = page.getByRole("combobox", { name: "Tasting notes" });
    await expect(combobox).toBeFocused();
    await combobox.fill("Meyer lemon");
    await combobox.press("Enter");

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.locator("[data-toast-title]", { hasText: "Tasting notes saved." })).toBeVisible();
    await expect(page.locator("[data-tag-item]", { hasText: "Meyer lemon" })).toBeVisible();
  });

  test("keeps paired merge confirmation buttons on one row at 390x844", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/demo#/settings/roasters");
    await expect(page.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });
    await expect(page.getByRole("heading", { name: "Roasters" })).toBeVisible();

    const firstRowBtn = page.locator("ul li button[aria-expanded]").first();
    await firstRowBtn.click();

    const mergeSelect = page.getByLabel("Merge into");
    await expect(mergeSelect).toBeVisible();
    await mergeSelect.selectOption({ index: 1 });

    await page.getByRole("button", { name: "Merge", exact: true }).click();

    const yesMergeBtn = page.getByRole("button", { name: "Yes, merge" });
    const backBtn = page.getByRole("button", { name: "Back" });
    await expect(yesMergeBtn).toBeVisible();
    await expect(backBtn).toBeVisible();

    const [yesBox, backBox] = await Promise.all([yesMergeBtn.boundingBox(), backBtn.boundingBox()]);
    expect(yesBox).not.toBeNull();
    expect(backBox).not.toBeNull();
    expect(Math.abs(yesBox!.y - backBox!.y)).toBeLessThanOrEqual(1);
    expect(backBox!.x).toBeGreaterThan(yesBox!.x);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("shows desktop return link, Settings active state, and mobile Back fallback on /demo#/orders/*", async ({
    page,
    context,
  }) => {
    // 1. Desktop /demo#/orders/77: visible Prices back link above <h1>, Settings active, header Back hidden.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/demo#/orders/77");
    await expect(page.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });

    const pricesReturn = page.locator("main a.row-action").first();
    await expect(pricesReturn).toBeVisible();
    await expect(pricesReturn).toHaveText("Prices");
    await expect(pricesReturn).toHaveAttribute("href", "/demo#/settings/prices");
    await expect(page.locator("header [data-settings-link]")).toHaveAttribute("aria-current", "page");
    await expect(page.locator("header a[data-back]")).toBeHidden();

    // 2. Desktop /demo#/orders/77?from=/bags/<linkedId>: inline return link uses the referring bag's name.
    const firstBagLink = page.locator("main table tbody a").first();
    const bagName = (await firstBagLink.textContent())?.trim() ?? "";
    const bagHref = (await firstBagLink.getAttribute("href")) ?? "";
    const bagPath = bagHref.replace(/^\/demo#/, "");
    expect(bagName.length).toBeGreaterThan(0);
    expect(bagPath).toMatch(/^\/bags\/\d+$/);

    await page.goto(`/demo#/orders/77?from=${encodeURIComponent(bagPath)}`);
    const bagReturn = page.locator("main a.row-action").first();
    await expect(bagReturn).toBeVisible();
    await expect(bagReturn).toHaveText(new RegExp(`${bagName}$`));
    await expect(bagReturn).toHaveAttribute("href", `/demo#${bagPath}`);

    // 3. Mobile direct visit to /demo#/orders/77 (depth 0): inline link hidden, [data-back] visible, TabBar Settings active, Back navigates to /settings/prices.
    const mobilePage = await context.newPage();
    try {
      await mobilePage.setViewportSize({ width: 390, height: 844 });
      await mobilePage.goto("/demo#/orders/77");
      await expect(mobilePage.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });

      await expect(mobilePage.locator("main a.row-action").first()).toBeHidden();
      const mobileBack = mobilePage.locator("header a[data-back]");
      await expect(mobileBack).toBeVisible();
      await expect(mobileBack).toHaveAttribute("href", "/demo#/settings/prices");
      await expect(
        mobilePage.locator("nav[data-tabbar]").getByRole("link", { name: "Settings", exact: true }),
      ).toHaveAttribute("aria-current", "page");

      await mobileBack.click();
      await expect(mobilePage).toHaveURL(/\/demo#\/settings\/prices$/);
    } finally {
      await mobilePage.close();
    }
  });

  test("the casing suggestion stays clickable while the list is open", async ({ page }) => {
    await page.goto("/demo#/add");
    await expect(page.getByText("Opening the demo…")).toBeHidden({ timeout: 15_000 });

    const process = page.getByRole("combobox", { name: "Process" });
    await process.fill("zz honey");
    const use = page.getByRole("button", { name: /^Use “/ });
    await expect(use).toBeVisible();
    await expect(page.getByRole("option", { name: /zz honey/ })).toBeVisible();
    await use.click();
    await expect(process).toHaveValue("Zz Honey");
  });
});
