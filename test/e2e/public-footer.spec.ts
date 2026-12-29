import { expect, test } from "./fixtures";

test.describe("PublicFooter coarse-pointer observer behavior", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("tall page triggers zero layout reads during active scroll and toggles data-at-footer near footer", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("page-end")).toBeAttached();

    const isCoarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
    expect(isCoarse).toBe(true);

    // At scroll top on a tall landing page, neither data-at-footer nor data-fits should be set.
    await expect(page.locator("html")).not.toHaveAttribute("data-at-footer", "");
    await expect(page.locator("footer")).not.toHaveAttribute("data-fits", "");

    // Instrument scrollHeight and page-end.getBoundingClientRect before active scrolling.
    await page.evaluate(() => {
      const win = window as unknown as {
        __scrollHeightReads: number;
        __pageEndRectReads: number;
      };
      win.__scrollHeightReads = 0;
      win.__pageEndRectReads = 0;

      const protoDesc = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight")!;
      Object.defineProperty(document.documentElement, "scrollHeight", {
        configurable: true,
        get() {
          win.__scrollHeightReads += 1;
          return protoDesc.get!.call(this);
        },
      });

      const pageEnd = document.querySelector("page-end")!;
      const origRect = pageEnd.getBoundingClientRect.bind(pageEnd);
      pageEnd.getBoundingClientRect = () => {
        win.__pageEndRectReads += 1;
        return origRect();
      };
    });

    // Scroll down in steps through the upper half of the tall page (still >200px above footer).
    const maxScroll = await page.evaluate(() => {
      const desc = Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight")!;
      return (desc.get!.call(document.documentElement) as number) - window.innerHeight;
    });
    expect(maxScroll).toBeGreaterThan(600);

    for (const frac of [0.1, 0.2, 0.3, 0.4, 0.5]) {
      const y = Math.round(maxScroll * frac);
      await page.evaluate((top) => window.scrollTo(0, top), y);
      await page.waitForTimeout(30);
    }

    const midCounts = await page.evaluate(() => {
      const win = window as unknown as {
        __scrollHeightReads: number;
        __pageEndRectReads: number;
      };
      return {
        scrollHeightReads: win.__scrollHeightReads,
        pageEndRectReads: win.__pageEndRectReads,
      };
    });
    expect(midCounts).toEqual({ scrollHeightReads: 0, pageEndRectReads: 0 });
    await expect(page.locator("html")).not.toHaveAttribute("data-at-footer", "");

    // Scroll to the bottom so page-end enters the 200px threshold -> data-at-footer turns on.
    await page.evaluate((top) => window.scrollTo(0, top), maxScroll);
    await expect(page.locator("html")).toHaveAttribute("data-at-footer", "");

    // Scroll back above the 200px threshold -> data-at-footer turns off.
    await page.evaluate(() => window.scrollTo(0, 100));
    await expect(page.locator("html")).not.toHaveAttribute("data-at-footer", "");

    // Scroll to bottom again, then back to 0 -> turns on then off.
    await page.evaluate((top) => window.scrollTo(0, top), maxScroll);
    await expect(page.locator("html")).toHaveAttribute("data-at-footer", "");
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.locator("html")).not.toHaveAttribute("data-at-footer", "");

    // Still zero layout reads from page-end across the entire scroll session.
    const finalCounts = await page.evaluate(() => {
      const win = window as unknown as {
        __scrollHeightReads: number;
        __pageEndRectReads: number;
      };
      return {
        scrollHeightReads: win.__scrollHeightReads,
        pageEndRectReads: win.__pageEndRectReads,
      };
    });
    expect(finalCounts).toEqual({ scrollHeightReads: 0, pageEndRectReads: 0 });

    // Removing page-end while at footer clears data-at-footer.
    await page.evaluate((top) => window.scrollTo(0, top), maxScroll);
    await expect(page.locator("html")).toHaveAttribute("data-at-footer", "");
    await page.evaluate(() => document.querySelector("page-end")?.remove());
    await expect(page.locator("html")).not.toHaveAttribute("data-at-footer", "");
  });

  test("short page toggles data-fits on load, dynamic height changes, and viewport resize", async ({ page }) => {
    await page.goto("/login");
    await expect(page.locator("page-end")).toBeAttached();

    // /login fits within 390x844 on initial load.
    await expect(page.locator("footer")).toHaveAttribute("data-fits", "");
    await expect(page.locator("html")).not.toHaveAttribute("data-at-footer", "");

    // Expanding body height beyond the viewport removes data-fits via ResizeObserver.
    await page.evaluate(() => {
      const spacer = document.createElement("div");
      spacer.id = "dynamic-spacer";
      spacer.style.height = "600px";
      document.querySelector("main")?.appendChild(spacer);
    });
    await expect(page.locator("footer")).not.toHaveAttribute("data-fits", "");

    // Removing the spacer restores data-fits via ResizeObserver.
    await page.evaluate(() => {
      document.getElementById("dynamic-spacer")?.remove();
    });
    await expect(page.locator("footer")).toHaveAttribute("data-fits", "");

    // Shrinking the viewport height below document height removes data-fits via resize listener.
    await page.setViewportSize({ width: 390, height: 320 });
    await expect(page.locator("footer")).not.toHaveAttribute("data-fits", "");

    // Growing the viewport height back restores data-fits.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator("footer")).toHaveAttribute("data-fits", "");
  });

  test("short scrollable page where page-end intersects at scrollY === 0 toggles data-at-footer on scroll", async ({
    page,
  }) => {
    await page.goto("/login");
    await expect(page.locator("page-end")).toBeAttached();

    // Make the page ~100px taller than the 844px viewport so page-end is already within 200px at scrollY === 0.
    const heights = await page.evaluate(() => {
      const main = document.querySelector("main")!;
      const spacer = document.createElement("div");
      const currentContentHeight = [...main.children].reduce((sum, el) => sum + el.getBoundingClientRect().height, 0);
      spacer.style.height = `${Math.max(80, Math.round(window.innerHeight - currentContentHeight - 180))}px`;
      main.appendChild(spacer);
      return {
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
        pageEndTop: document.querySelector("page-end")!.getBoundingClientRect().top,
      };
    });
    expect(heights.scrollHeight).toBeGreaterThan(heights.innerHeight);
    expect(heights.pageEndTop).toBeLessThanOrEqual(heights.innerHeight + 200);
    await expect(page.locator("footer")).not.toHaveAttribute("data-fits", "");

    // At scrollY === 0, data-at-footer must remain off even though page-end intersects.
    await expect(page.locator("html")).not.toHaveAttribute("data-at-footer", "");

    // Scrolling past 0 turns data-at-footer on.
    await page.evaluate(() => window.scrollTo(0, 60));
    await expect(page.locator("html")).toHaveAttribute("data-at-footer", "");

    // Scrolling back to 0 turns data-at-footer off.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.locator("html")).not.toHaveAttribute("data-at-footer", "");
  });
});
