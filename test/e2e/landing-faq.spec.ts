import type { Page } from "playwright/test";
import { expect, test } from "./fixtures";

interface ProbeSession {
  probeRectReads: number;
  connectedOpenWrites: number;
  detachedOpenWrites: number;
}

async function installReflowTracker(page: Page) {
  await page.addInitScript(() => {
    const sessions: ProbeSession[] = [];
    let currentSession: ProbeSession | null = null;
    (window as unknown as { __faqProbeSessions: ProbeSession[] }).__faqProbeSessions = sessions;

    const origAppendChild = Node.prototype.appendChild;
    Node.prototype.appendChild = function <T extends Node>(child: T): T {
      if (child instanceof HTMLElement && child.classList.contains("probe")) {
        currentSession = { probeRectReads: 0, connectedOpenWrites: 0, detachedOpenWrites: 0 };
        sessions.push(currentSession);
      }
      return origAppendChild.call(this, child) as T;
    };

    const origRemove = Element.prototype.remove;
    Element.prototype.remove = function () {
      if (this.classList.contains("probe")) {
        currentSession = null;
      }
      return origRemove.call(this);
    };

    const origGetRect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      if (currentSession && this.classList.contains("probe")) {
        currentSession.probeRectReads += 1;
      }
      return origGetRect.call(this);
    };

    const recordOpenWrite = (el: Element) => {
      if (el.tagName !== "DETAILS") return;
      if (el.closest(".probe")) {
        if (currentSession) {
          currentSession.connectedOpenWrites += 1;
        }
      }
    };

    const origSetAttr = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (name: string, value: string) {
      if (name === "open") recordOpenWrite(this);
      return origSetAttr.call(this, name, value);
    };

    const origToggleAttr = Element.prototype.toggleAttribute;
    Element.prototype.toggleAttribute = function (name: string, force?: boolean) {
      if (name === "open") recordOpenWrite(this);
      return origToggleAttr.call(this, name, force);
    };

    const origOpenDesc = Object.getOwnPropertyDescriptor(HTMLDetailsElement.prototype, "open");
    if (origOpenDesc?.set && origOpenDesc.get) {
      Object.defineProperty(HTMLDetailsElement.prototype, "open", {
        configurable: true,
        get() {
          return origOpenDesc.get!.call(this);
        },
        set(val: boolean) {
          recordOpenWrite(this);
          origOpenDesc.set!.call(this, val);
        },
      });
    }
  });
}

async function measureActualTallestSingleOpen(
  page: Page,
): Promise<{ reserved: number; tallest: number; itemCount: number }> {
  return page.evaluate(async () => {
    await document.fonts.ready;
    const list = document.querySelector<HTMLElement>(".answers");
    if (!list) throw new Error("Missing .answers element");

    const reserved = Number.parseFloat(list.style.minHeight);
    const items = [...list.querySelectorAll("details")];

    // Measure ground-truth tallest single-open height using an independent probe.
    const landing = list.closest<HTMLElement>(".landing");
    if (!landing) throw new Error("Missing .landing element");

    const checkProbe = list.cloneNode(true) as HTMLElement;
    checkProbe.style.minHeight = "";
    checkProbe.style.width = `${list.getBoundingClientRect().width}px`;
    checkProbe.classList.add("probe");
    checkProbe.inert = true;
    // Mark as test-only so we don't confuse probe cleanup assertions.
    checkProbe.dataset.testProbe = "true";

    const probeItems = [...checkProbe.querySelectorAll("details")];
    for (const item of probeItems) item.removeAttribute("name");

    landing.appendChild(checkProbe);
    let tallest = 0;
    try {
      for (const item of probeItems) {
        for (const other of probeItems) {
          other.toggleAttribute("open", other === item);
        }
        tallest = Math.max(tallest, Math.ceil(checkProbe.getBoundingClientRect().height));
      }
    } finally {
      checkProbe.remove();
    }

    return { reserved, tallest, itemCount: items.length };
  });
}

test.describe("landing FAQ single-pass height reservation", () => {
  for (const [label, viewport] of [
    ["desktop", { width: 1280, height: 800 }],
    ["mobile", { width: 390, height: 844 }],
  ] as const) {
    test(`reserves exact tallest FAQ height in a single layout pass on ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await installReflowTracker(page);

      const response = await page.goto("/");
      expect(response?.status()).toBe(200);

      await page.evaluate(() => document.fonts.ready);
      await expect(page.locator(".answers")).toBeVisible();

      // Verify zero leftover .probe nodes.
      expect(await page.locator(".probe").count()).toBe(0);

      // Verify every reserve() call executed a single layout pass (1 probe rect read, 0 open writes while connected).
      const sessions = await page.evaluate(
        () => (window as unknown as { __faqProbeSessions: ProbeSession[] }).__faqProbeSessions,
      );
      expect(sessions.length).toBeGreaterThanOrEqual(1);
      for (const session of sessions) {
        expect(session.probeRectReads).toBe(1);
        expect(session.connectedOpenWrites).toBe(0);
      }

      // Verify reserved minHeight matches the true tallest single-open FAQ state within 1px.
      const { reserved, tallest, itemCount } = await measureActualTallestSingleOpen(page);
      expect(itemCount).toBe(5);
      expect(reserved).toBeGreaterThan(0);
      expect(Math.abs(reserved - tallest)).toBeLessThanOrEqual(1);
    });
  }

  test("recalculates reserved height on viewport resize using a single layout pass", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await installReflowTracker(page);

    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);

    const desktopMinHeight = await page.evaluate(() =>
      Number.parseFloat(document.querySelector<HTMLElement>(".answers")!.style.minHeight),
    );
    const sessionsBeforeResize = await page.evaluate(
      () => (window as unknown as { __faqProbeSessions: ProbeSession[] }).__faqProbeSessions.length,
    );

    await page.setViewportSize({ width: 390, height: 844 });

    await expect
      .poll(async () =>
        page.evaluate(() => Number.parseFloat(document.querySelector<HTMLElement>(".answers")!.style.minHeight)),
      )
      .not.toBe(desktopMinHeight);

    const sessionsAfterResize = await page.evaluate(
      () => (window as unknown as { __faqProbeSessions: ProbeSession[] }).__faqProbeSessions,
    );
    expect(sessionsAfterResize.length).toBeGreaterThan(sessionsBeforeResize);
    for (const session of sessionsAfterResize) {
      expect(session.probeRectReads).toBe(1);
      expect(session.connectedOpenWrites).toBe(0);
    }

    const { reserved, tallest } = await measureActualTallestSingleOpen(page);
    expect(Math.abs(reserved - tallest)).toBeLessThanOrEqual(1);
    expect(await page.locator(".probe").count()).toBe(0);
  });
});
