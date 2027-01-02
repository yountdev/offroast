// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vitest";

const scriptPath = "../../src/components/ChangelogContent.astro?astro&type=script&index=0&lang.ts";

interface GeometryCounters {
  offsetHeightReads: number;
  offsetTopReads: number;
  ops: string[];
}

function buildChangelogDom(count = 15) {
  const ids = Array.from({ length: count }, (_, i) => `2026-01-${String(count - i).padStart(2, "0")}`);
  document.body.innerHTML = `
    <nav aria-label="Releases" data-changelog-nav>
      <ul data-changelog-nav-list>
        <li aria-hidden="true" data-changelog-pill></li>
        ${ids
          .map(
            (id, i) => `
          <li>
            <a
              href="#release-${id}"
              data-nav-id="${id}"
              ${i === 0 ? 'aria-current="true"' : ""}
              class="${i === 0 ? "font-semibold text-ink" : "text-muted"}"
            >${id}</a>
          </li>`,
          )
          .join("")}
      </ul>
    </nav>
    <div data-changelog-list>
      ${ids
        .map(
          (id) => `
        <article id="release-${id}" data-entry-id="${id}">
          <span class="hidden" data-entry-new>New</span>
        </article>`,
        )
        .join("")}
    </div>
  `;

  const navLinks = [...document.querySelectorAll<HTMLAnchorElement>("[data-nav-id]")];
  const articles = [...document.querySelectorAll<HTMLElement>("[data-entry-id]")];
  const pill = document.querySelector<HTMLElement>("[data-changelog-pill]")!;

  const counters: GeometryCounters = {
    offsetHeightReads: 0,
    offsetTopReads: 0,
    ops: [],
  };

  for (const [index, link] of navLinks.entries()) {
    const item = link.parentElement!;
    Object.defineProperty(item, "offsetHeight", {
      configurable: true,
      get() {
        counters.offsetHeightReads += 1;
        counters.ops.push(`read:offsetHeight:${index}`);
        return 32;
      },
    });
    Object.defineProperty(item, "offsetTop", {
      configurable: true,
      get() {
        counters.offsetTopReads += 1;
        counters.ops.push(`read:offsetTop:${index}`);
        return index * 34;
      },
    });
  }

  return { ids, navLinks, articles, pill, counters };
}

function createRafController() {
  let nextId = 1;
  const pending = new Map<number, FrameRequestCallback>();

  const requestSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
    const id = nextId++;
    pending.set(id, cb);
    return id;
  });

  const cancelSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
    pending.delete(id);
  });

  const flushRaf = () => {
    const callbacks = [...pending.values()];
    pending.clear();
    for (const cb of callbacks) cb(0);
  };

  return { pending, requestSpy, cancelSpy, flushRaf };
}

function setArticleTops(articles: HTMLElement[], tops: number[]) {
  return articles.map((article, i) =>
    vi.spyOn(article, "getBoundingClientRect").mockReturnValue({ top: tops[i] } as DOMRect),
  );
}

afterEach(() => {
  document.body.innerHTML = "";
  document.dispatchEvent(new Event("astro:page-load"));
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("changelog content script", () => {
  test("tracks active release on scroll, updates only changed links, and stops scanning past threshold", async () => {
    await import(/* @vite-ignore */ scriptPath);
    const { navLinks, articles, pill } = buildChangelogDom(5);
    const { flushRaf } = createRafController();

    const tops = [40, 220, 420, 620, 820];
    const rectSpies = articles.map((article, i) =>
      vi.spyOn(article, "getBoundingClientRect").mockImplementation(() => ({ top: tops[i] }) as DOMRect),
    );

    document.dispatchEvent(new Event("astro:page-load"));

    expect(navLinks[0].getAttribute("aria-current")).toBe("true");
    expect(pill.style.height).toBe("32px");
    expect(pill.style.transform).toBe("translateY(0px)");

    // Scroll so releases 0..2 are at or above 120px, while releases 3..4 are below.
    tops.splice(0, tops.length, -400, -100, 80, 300, 520);
    window.dispatchEvent(new Event("scroll"));
    flushRaf();

    expect(navLinks[0].getAttribute("aria-current")).toBeNull();
    expect(navLinks[0].classList.contains("font-semibold")).toBe(false);
    expect(navLinks[0].classList.contains("text-ink")).toBe(false);
    expect(navLinks[0].classList.contains("text-muted")).toBe(true);

    expect(navLinks[2].getAttribute("aria-current")).toBe("true");
    expect(navLinks[2].classList.contains("font-semibold")).toBe(true);
    expect(navLinks[2].classList.contains("text-ink")).toBe(true);
    expect(navLinks[2].classList.contains("text-muted")).toBe(false);

    expect(pill.style.height).toBe("32px");
    expect(pill.style.transform).toBe("translateY(68px)");

    // Loop broke at article 3 (top 300 > 120), so article 4 was never measured.
    expect(rectSpies[0]).toHaveBeenCalledTimes(1);
    expect(rectSpies[1]).toHaveBeenCalledTimes(1);
    expect(rectSpies[2]).toHaveBeenCalledTimes(1);
    expect(rectSpies[3]).toHaveBeenCalledTimes(1);
    expect(rectSpies[4]).not.toHaveBeenCalled();
  });

  test("performs zero class toggles and zero geometry reads across repeated scroll frames on the same release", async () => {
    await import(/* @vite-ignore */ scriptPath);
    const { navLinks, articles, counters } = buildChangelogDom(15);
    const { flushRaf } = createRafController();

    setArticleTops(
      articles,
      articles.map((_, i) => i * 250 + 20),
    );

    document.dispatchEvent(new Event("astro:page-load"));

    // Reset counters after initial movePill(navLinks[0]).
    counters.offsetHeightReads = 0;
    counters.offsetTopReads = 0;

    const classSpies = navLinks.flatMap((link) => [
      vi.spyOn(link.classList, "add"),
      vi.spyOn(link.classList, "remove"),
      vi.spyOn(link.classList, "toggle"),
      vi.spyOn(link, "setAttribute"),
      vi.spyOn(link, "removeAttribute"),
    ]);

    for (let frame = 0; frame < 5; frame++) {
      window.dispatchEvent(new Event("scroll"));
      flushRaf();
    }

    expect(counters.offsetHeightReads).toBe(0);
    expect(counters.offsetTopReads).toBe(0);
    for (const spy of classSpies) {
      expect(spy).not.toHaveBeenCalled();
    }
  });

  test("reads offsetHeight and offsetTop before any DOM class, attribute, or pill style writes", async () => {
    await import(/* @vite-ignore */ scriptPath);
    const { navLinks, articles, pill, counters } = buildChangelogDom(4);
    const { flushRaf } = createRafController();

    const tops = [20, 220, 420, 620];
    articles.forEach((article, i) => {
      vi.spyOn(article, "getBoundingClientRect").mockImplementation(() => ({ top: tops[i] }) as DOMRect);
    });

    document.dispatchEvent(new Event("astro:page-load"));
    counters.ops.length = 0;

    for (const [index, link] of navLinks.entries()) {
      const origAdd = link.classList.add.bind(link.classList);
      const origRemove = link.classList.remove.bind(link.classList);
      const origSetAttr = link.setAttribute.bind(link);
      const origRemoveAttr = link.removeAttribute.bind(link);

      vi.spyOn(link.classList, "add").mockImplementation((...tokens) => {
        counters.ops.push(`write:classAdd:${index}`);
        return origAdd(...tokens);
      });
      vi.spyOn(link.classList, "remove").mockImplementation((...tokens) => {
        counters.ops.push(`write:classRemove:${index}`);
        return origRemove(...tokens);
      });
      vi.spyOn(link, "setAttribute").mockImplementation((name, value) => {
        counters.ops.push(`write:setAttribute:${index}:${name}`);
        return origSetAttr(name, value);
      });
      vi.spyOn(link, "removeAttribute").mockImplementation((name) => {
        counters.ops.push(`write:removeAttribute:${index}:${name}`);
        return origRemoveAttr(name);
      });
    }

    const realStyle = pill.style;
    const styleProxy = new Proxy(realStyle, {
      set(target, prop, value, receiver) {
        if (prop === "height" || prop === "transform") {
          counters.ops.push(`write:pill:${prop}`);
        }
        return Reflect.set(target, prop, value, receiver);
      },
    });
    Object.defineProperty(pill, "style", {
      configurable: true,
      get: () => styleProxy,
    });

    // Advance active release from 0 to 1.
    tops.splice(0, tops.length, -180, 60, 260, 460);
    window.dispatchEvent(new Event("scroll"));
    flushRaf();

    const firstWriteIndex = counters.ops.findIndex((op) => op.startsWith("write:"));
    const lastReadIndex = counters.ops.findLastIndex((op) => op.startsWith("read:"));

    expect(lastReadIndex).toBeGreaterThanOrEqual(0);
    expect(firstWriteIndex).toBeGreaterThan(lastReadIndex);
    expect(counters.ops.slice(0, firstWriteIndex)).toEqual(["read:offsetHeight:1", "read:offsetTop:1"]);
    expect(counters.ops.slice(firstWriteIndex)).toContain("write:pill:height");
    expect(counters.ops.slice(firstWriteIndex)).toContain("write:pill:transform");
  });

  test("pins clicked release until wheel, touchmove, or navigation keydown releases it", async () => {
    await import(/* @vite-ignore */ scriptPath);
    const { navLinks, articles, pill } = buildChangelogDom(4);
    const { requestSpy, flushRaf } = createRafController();

    setArticleTops(articles, [20, 220, 420, 620]);
    document.dispatchEvent(new Event("astro:page-load"));

    // Click the last release link to pin it.
    navLinks[3].click();
    expect(navLinks[3].getAttribute("aria-current")).toBe("true");
    expect(navLinks[0].getAttribute("aria-current")).toBeNull();
    expect(pill.style.transform).toBe("translateY(102px)");

    // While pinned, scroll events return early without scheduling rAF.
    requestSpy.mockClear();
    window.dispatchEvent(new Event("scroll"));
    expect(requestSpy).not.toHaveBeenCalled();
    expect(navLinks[3].getAttribute("aria-current")).toBe("true");

    // Non-navigation keys do not release the pin.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }));
    window.dispatchEvent(new Event("scroll"));
    expect(requestSpy).not.toHaveBeenCalled();
    expect(navLinks[3].getAttribute("aria-current")).toBe("true");

    // Wheel releases the pin; next scroll updates to the visible release (0).
    window.dispatchEvent(new Event("wheel"));
    window.dispatchEvent(new Event("scroll"));
    expect(requestSpy).toHaveBeenCalledTimes(1);
    flushRaf();
    expect(navLinks[0].getAttribute("aria-current")).toBe("true");
    expect(navLinks[3].getAttribute("aria-current")).toBeNull();

    // Pin again, verify touchmove releases it.
    navLinks[2].click();
    expect(navLinks[2].getAttribute("aria-current")).toBe("true");
    window.dispatchEvent(new Event("touchmove"));
    window.dispatchEvent(new Event("scroll"));
    flushRaf();
    expect(navLinks[0].getAttribute("aria-current")).toBe("true");

    // Pin again, verify navigation keydown releases it.
    navLinks[1].click();
    expect(navLinks[1].getAttribute("aria-current")).toBe("true");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "PageDown" }));
    window.dispatchEvent(new Event("scroll"));
    flushRaf();
    expect(navLinks[0].getAttribute("aria-current")).toBe("true");
  });

  test("cancels pending animation frame and removes window listeners on astro:page-load cleanup", async () => {
    await import(/* @vite-ignore */ scriptPath);
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");
    const { articles } = buildChangelogDom(3);
    const { pending, cancelSpy } = createRafController();

    setArticleTops(articles, [20, 220, 420]);
    document.dispatchEvent(new Event("astro:page-load"));

    const addedEvents = addSpy.mock.calls.map(([type]) => type);
    expect(addedEvents).toEqual(expect.arrayContaining(["scroll", "wheel", "touchmove", "keydown"]));

    // Queue a scroll frame without flushing it.
    window.dispatchEvent(new Event("scroll"));
    expect(pending.size).toBe(1);
    const queuedFrameId = [...pending.keys()][0];

    // Navigating away cancels the pending frame and removes all 4 listeners.
    document.body.innerHTML = "<main>Other page</main>";
    document.dispatchEvent(new Event("astro:page-load"));

    expect(cancelSpy).toHaveBeenCalledWith(queuedFrameId);
    expect(pending.size).toBe(0);
    const removedEvents = removeSpy.mock.calls.map(([type]) => type);
    expect(removedEvents).toEqual(expect.arrayContaining(["scroll", "wheel", "touchmove", "keydown"]));
  });

  test("reduces DOM writes and geometry reads across a 15-release scroll sequence", async () => {
    await import(/* @vite-ignore */ scriptPath);
    const releaseCount = 15;
    const framesPerRelease = 4;
    const totalFrames = releaseCount * framesPerRelease;
    const { navLinks, articles, counters } = buildChangelogDom(releaseCount);
    const { flushRaf } = createRafController();

    const tops = articles.map((_, i) => i * 300 + 20);
    const rectSpies = articles.map((article, i) =>
      vi.spyOn(article, "getBoundingClientRect").mockImplementation(() => ({ top: tops[i] }) as DOMRect),
    );

    document.dispatchEvent(new Event("astro:page-load"));

    // Reset counters after initial layout.
    counters.offsetHeightReads = 0;
    counters.offsetTopReads = 0;

    let classWrites = 0;
    for (const link of navLinks) {
      const origAdd = link.classList.add.bind(link.classList);
      const origRemove = link.classList.remove.bind(link.classList);
      vi.spyOn(link.classList, "add").mockImplementation((...tokens) => {
        classWrites += tokens.length;
        return origAdd(...tokens);
      });
      vi.spyOn(link.classList, "remove").mockImplementation((...tokens) => {
        classWrites += tokens.length;
        return origRemove(...tokens);
      });
    }

    // Scroll smoothly through all 15 releases (4 frames per release = 60 scroll frames).
    for (let release = 0; release < releaseCount; release++) {
      for (let subFrame = 0; subFrame < framesPerRelease; subFrame++) {
        const scrollY = release * 300 + subFrame * 50;
        for (let i = 0; i < releaseCount; i++) {
          tops[i] = i * 300 + 20 - scrollY;
        }
        window.dispatchEvent(new Event("scroll"));
        flushRaf();
      }
    }

    const totalGeometryReads = counters.offsetHeightReads + counters.offsetTopReads;
    const totalRectReads = rectSpies.reduce((sum, spy) => sum + spy.mock.calls.length, 0);

    // Baseline (before): every frame ran setActive on all 15 links (60 * 15 * 3 = 2700 class writes),
    // read offsetHeight + offsetTop on every frame (60 * 2 = 120 geometry reads),
    // and scanned all 15 articles on every frame (60 * 15 = 900 rect reads).
    const baselineClassWrites = totalFrames * releaseCount * 3;
    const baselineGeometryReads = totalFrames * 2;
    const baselineRectReads = totalFrames * releaseCount;

    // After: only 14 release transitions perform geometry reads (14 * 2 = 28) and class updates (14 * 6 = 84).
    const expectedTransitions = releaseCount - 1;
    expect(totalGeometryReads).toBe(expectedTransitions * 2);
    expect(totalGeometryReads).toBeLessThan(baselineGeometryReads / 4);

    expect(classWrites).toBe(expectedTransitions * 6);
    expect(classWrites).toBeLessThan(baselineClassWrites / 30);

    expect(totalRectReads).toBeLessThan(baselineRectReads * 0.65);
  });
});
