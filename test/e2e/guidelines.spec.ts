import { expect, test } from "./fixtures";

test.describe("Guidelines #type mobile layout", () => {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 320, height: 640 },
  ]) {
    test(`aligns all #type specimens in a shared right column without horizontal overflow at ${viewport.width}x${viewport.height}`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      const res = await page.goto("/guidelines");
      expect(res?.status()).toBe(200);

      const rows = page.locator("#type ul > li");
      await expect(rows).toHaveCount(5);

      const layout = await page.evaluate(() => {
        const items = [...document.querySelectorAll("#type ul > li")].map((li) => {
          const spans = li.querySelectorAll(":scope > span");
          const rowRect = li.getBoundingClientRect();
          const labelRect = spans[0].getBoundingClientRect();
          const specimenRect = spans[1].getBoundingClientRect();
          return {
            label: spans[0].textContent?.trim() ?? "",
            specimen: spans[1].textContent?.trim() ?? "",
            rowRight: rowRect.right,
            labelRight: labelRect.right,
            specimenLeft: specimenRect.left,
            specimenRight: specimenRect.right,
          };
        });
        return {
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          items,
        };
      });

      expect(layout.scrollWidth).toBeLessThanOrEqual(layout.innerWidth);
      expect(layout.items).toHaveLength(5);

      const sharedSpecimenLeft = layout.items[0].specimenLeft;
      for (const item of layout.items) {
        expect(item.specimenLeft, `${item.label} specimen should sit to the right of its label`).toBeGreaterThanOrEqual(
          item.labelRight,
        );
        expect(
          Math.abs(item.specimenLeft - sharedSpecimenLeft),
          `${item.label} specimen should align with the shared column edge`,
        ).toBeLessThanOrEqual(1);
        expect(item.specimenRight, `${item.label} specimen should not overflow its row`).toBeLessThanOrEqual(
          item.rowRight + 1,
        );
      }
    });
  }
});
