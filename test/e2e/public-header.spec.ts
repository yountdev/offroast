import { expect, test } from "./fixtures";

const PUBLIC_ROUTES = ["/", "/login", "/signup", "/help", "/changelog"] as const;

const WCAG_TEXT_SPACING_CSS = `
  * {
    line-height: 1.5 !important;
    letter-spacing: 0.12em !important;
    word-spacing: 0.16em !important;
  }
  p {
    margin-bottom: 2em !important;
  }
`;

test.describe("PublicHeader narrow-viewport reflow and text spacing", () => {
  test.use({
    viewport: { width: 320, height: 640 },
  });

  for (const route of PUBLIC_ROUTES) {
    test(`${route} stays within 320px with WCAG 1.4.12 text spacing overrides`, async ({ page }) => {
      await page.goto(route);
      await expect(page.locator("header[data-site-header]")).toBeVisible();

      // Default text spacing at 320px has zero horizontal overflow.
      const defaultOverflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(defaultOverflow.scrollWidth).toBeLessThanOrEqual(defaultOverflow.innerWidth);

      // Apply WCAG 2.2 SC 1.4.12 text spacing overrides.
      await page.addStyleTag({ content: WCAG_TEXT_SPACING_CSS });

      const spacedMetrics = await page.evaluate(() => {
        const header = document.querySelector("header[data-site-header]")!;
        const headerRect = header.getBoundingClientRect();
        const links = [...header.querySelectorAll<HTMLAnchorElement>(".bar a")].filter((el) => {
          const style = getComputedStyle(el);
          return style.display !== "none" && style.visibility !== "hidden" && el.getBoundingClientRect().width > 0;
        });

        return {
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          headerRight: headerRect.right,
          links: links.map((el) => {
            const rect = el.getBoundingClientRect();
            return {
              text: el.textContent?.trim() || el.getAttribute("aria-label") || "",
              left: rect.left,
              right: rect.right,
              top: rect.top,
              bottom: rect.bottom,
              width: rect.width,
              height: rect.height,
              overflowX: el.scrollWidth > el.clientWidth + 1,
            };
          }),
        };
      });

      expect(spacedMetrics.scrollWidth).toBeLessThanOrEqual(spacedMetrics.innerWidth);
      expect(spacedMetrics.headerRight).toBeLessThanOrEqual(spacedMetrics.innerWidth + 0.5);
      expect(spacedMetrics.links.length).toBeGreaterThanOrEqual(2);

      for (const link of spacedMetrics.links) {
        expect(link.left, `${route} link "${link.text}" clipped on left`).toBeGreaterThanOrEqual(-0.5);
        expect(link.right, `${route} link "${link.text}" overflows viewport`).toBeLessThanOrEqual(
          spacedMetrics.innerWidth + 0.5,
        );
        expect(link.height, `${route} link "${link.text}" below 24px target height`).toBeGreaterThanOrEqual(24);
        expect(link.overflowX, `${route} link "${link.text}" clips its own text`).toBe(false);
      }

      // Verify visible header links do not overlap each other.
      for (let i = 0; i < spacedMetrics.links.length; i += 1) {
        for (let j = i + 1; j < spacedMetrics.links.length; j += 1) {
          const a = spacedMetrics.links[i]!;
          const b = spacedMetrics.links[j]!;
          const overlapsX = a.left < b.right - 0.5 && b.left < a.right - 0.5;
          const overlapsY = a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
          expect(overlapsX && overlapsY, `${route} links "${a.text}" and "${b.text}" overlap`).toBe(false);
        }
      }
    });
  }
});

test.describe("PublicHeader desktop layout", () => {
  test.use({
    viewport: { width: 1280, height: 800 },
  });

  test("keeps .mark and .end on one row with active nav marker aligned to header bottom border", async ({ page }) => {
    await page.goto("/login");
    const header = page.locator("header[data-site-header]");
    await expect(header).toBeVisible();

    const activeSignIn = header.locator('a.sign-in[aria-current="page"]');
    await expect(activeSignIn).toBeVisible();

    const metrics = await page.evaluate(() => {
      const hdr = document.querySelector("header[data-site-header]")!;
      const hdrRect = hdr.getBoundingClientRect();
      const markRect = hdr.querySelector(".mark")!.getBoundingClientRect();
      const endRect = hdr.querySelector(".end")!.getBoundingClientRect();
      const markerRect = hdr
        .querySelector('a.sign-in[aria-current="page"] > [data-nav-marker]')!
        .getBoundingClientRect();
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        headerBottom: hdrRect.bottom,
        markTop: markRect.top,
        markBottom: markRect.bottom,
        endTop: endRect.top,
        endBottom: endRect.bottom,
        markerBottom: markerRect.bottom,
        markerHeight: markerRect.height,
      };
    });

    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth);
    // .mark and .end share one horizontal row (their vertical ranges overlap cleanly).
    expect(metrics.markTop).toBeLessThan(metrics.endBottom);
    expect(metrics.endTop).toBeLessThan(metrics.markBottom);
    expect(
      Math.abs((metrics.markTop + metrics.markBottom) / 2 - (metrics.endTop + metrics.endBottom) / 2),
    ).toBeLessThanOrEqual(2);
    // Active [data-nav-marker] sits flush with the header bottom border (within 2px border tolerance).
    expect(metrics.markerHeight).toBeGreaterThanOrEqual(2);
    expect(Math.abs(metrics.headerBottom - metrics.markerBottom)).toBeLessThanOrEqual(2);
  });
});
