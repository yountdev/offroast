// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vitest";

const scriptPath = "../../src/components/help/HelpTopicContent.astro?astro&type=script&index=0&lang.ts";

function buildTopicDom() {
  document.body.innerHTML = `
    <nav aria-label="On this page" data-help-toc>
      <ul>
        <li><a href="#sec-a">Section A</a></li>
        <li><a href="#sec-b">Section B</a></li>
      </ul>
    </nav>
    <div class="help-doc" data-help-doc>
      <h2 id="sec-a" tabindex="-1">Section A<a class="help-anchor" href="#sec-a" aria-hidden="true" tabindex="-1">#</a></h2>
      <p>Body A</p>
      <h2 id="sec-b" tabindex="-1">Section B<a class="help-anchor" href="#sec-b" aria-hidden="true" tabindex="-1">#</a></h2>
      <p>Body B</p>
    </div>
    <nav aria-label="On this page" data-help-toc data-help-toc-desktop>
      <ul>
        <li><a href="#sec-a" aria-current="location">Section A</a></li>
        <li><a href="#sec-b">Section B</a></li>
      </ul>
    </nav>
  `;
}

afterEach(() => {
  document.body.innerHTML = "";
  document.dispatchEvent(new Event("astro:page-load"));
  history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

describe("help topic page script", () => {
  test("scrolls to and focuses destination heading on anchor click and pins aria-current until user scrolls", async () => {
    await import(/* @vite-ignore */ scriptPath);
    buildTopicDom();

    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    const headingA = document.getElementById("sec-a")!;
    const headingB = document.getElementById("sec-b")!;
    vi.spyOn(headingA, "getBoundingClientRect").mockReturnValue({ top: 40 } as DOMRect);
    vi.spyOn(headingB, "getBoundingClientRect").mockReturnValue({ top: 400 } as DOMRect);
    let rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    const flushRaf = () => {
      const pending = rafQueue;
      rafQueue = [];
      for (const cb of pending) cb(0);
    };

    document.dispatchEvent(new Event("astro:page-load"));

    const desktopLinks = [...document.querySelectorAll<HTMLAnchorElement>('[data-help-toc-desktop] a[href^="#"]')];
    expect(desktopLinks[0].getAttribute("aria-current")).toBe("location");
    expect(desktopLinks[1].getAttribute("aria-current")).toBeNull();

    // Clicking a TOC link scrolls, focuses heading, updates hash, and pins active section.
    desktopLinks[1].click();
    expect(scrollSpy).toHaveBeenCalledWith({ block: "start" });
    expect(document.activeElement).toBe(headingB);
    expect(location.hash).toBe("#sec-b");
    expect(desktopLinks[1].getAttribute("aria-current")).toBe("location");
    expect(desktopLinks[0].getAttribute("aria-current")).toBeNull();

    // While pinned, a scroll event alone keeps the clicked heading highlighted.
    window.dispatchEvent(new Event("scroll"));
    flushRaf();
    expect(desktopLinks[1].getAttribute("aria-current")).toBe("location");

    // A user wheel gesture releases the pin, and the next scroll updates to the visible heading.
    window.dispatchEvent(new Event("wheel"));
    window.dispatchEvent(new Event("scroll"));
    flushRaf();
    expect(desktopLinks[0].getAttribute("aria-current")).toBe("location");
    expect(desktopLinks[1].getAttribute("aria-current")).toBeNull();

    // Clicking a trailing .help-anchor focuses its heading cleanly.
    const anchorB = headingB.querySelector<HTMLAnchorElement>(".help-anchor")!;
    anchorB.click();
    expect(document.activeElement).toBe(headingB);
    expect(location.hash).toBe("#sec-b");
    expect(desktopLinks[1].getAttribute("aria-current")).toBe("location");
    expect(desktopLinks[0].getAttribute("aria-current")).toBeNull();
  });

  test("cleans up window listeners on astro:page-load navigation", async () => {
    await import(/* @vite-ignore */ scriptPath);
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    buildTopicDom();
    document.dispatchEvent(new Event("astro:page-load"));

    const addedEvents = addSpy.mock.calls.map(([type]) => type);
    expect(addedEvents).toEqual(expect.arrayContaining(["scroll", "wheel", "touchmove", "keydown"]));

    // Navigating to a non-help page cleans up all 4 window listeners without re-adding them.
    document.body.innerHTML = "<main>Other page</main>";
    document.dispatchEvent(new Event("astro:page-load"));

    const removedEvents = removeSpy.mock.calls.map(([type]) => type);
    expect(removedEvents).toEqual(expect.arrayContaining(["scroll", "wheel", "touchmove", "keydown"]));
  });
});
