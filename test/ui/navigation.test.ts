import { afterEach, expect, it, vi } from "vitest";
import { NETWORK_ERROR, onNavFailed } from "../../src/lib/client";
import { dismissToasts, queueToast, saveScroll } from "../../src/lib/toast";

vi.mock("../../src/lib/preload-bag-image", () => ({
  installBagImagePreload: vi.fn(),
  preloadBagImage: vi.fn(),
}));

import { preloadBagImage } from "../../src/lib/preload-bag-image";
import "../../src/scripts/navigation";

const mockedPreloadBagImage = vi.mocked(preloadBagImage);

function mountToastHost() {
  document.body.innerHTML = `<section aria-label="Notifications" data-toast-host><ol data-toast-list></ol></section>`;
}

function header(path: string) {
  const href = path.startsWith("/settings") ? "/settings/account" : path;
  return `<header data-site-header><a aria-current="page" href="${href}"><span data-nav-marker></span></a></header>`;
}

function makeVisible(el: Element, rect = new DOMRect(0, 40, 80, 24)) {
  el.getClientRects = () => [rect] as unknown as DOMRectList;
  el.getBoundingClientRect = () => rect;
}

function makeHidden(el: Element) {
  el.getClientRects = () => [] as unknown as DOMRectList;
  el.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
}

function dispatchBeforeSwap(options: {
  from: string;
  to: string;
  navigationType?: "push" | "replace" | "traverse";
  sourceElement?: Element;
  viewTransition?: {
    ready?: Promise<void>;
    skipTransition: ReturnType<typeof vi.fn>;
    finished: Promise<void>;
  };
}) {
  const viewTransition = {
    ready: Promise.resolve(),
    skipTransition: vi.fn(),
    finished: Promise.resolve(),
    ...options.viewTransition,
  };
  const event = Object.assign(new Event("astro:before-swap"), {
    from: new URL(options.from, "https://offroast.app"),
    to: new URL(options.to, "https://offroast.app"),
    navigationType: options.navigationType ?? "push",
    sourceElement: options.sourceElement,
    viewTransition,
  });
  document.dispatchEvent(event);
  return { event, viewTransition };
}

async function prepare(from: string, to: string, top: number) {
  document.body.innerHTML = header(from);
  document.querySelector("[data-nav-marker]")!.getBoundingClientRect = () => new DOMRect(0, top, 60, 2);
  const newDocument = document.implementation.createHTMLDocument();
  newDocument.body.innerHTML = header(to);
  const event = Object.assign(new Event("astro:before-preparation"), {
    from: new URL(from, "https://offroast.app"),
    to: new URL(to, "https://offroast.app"),
    newDocument,
    signal: new AbortController().signal,
    loader: async () => {},
  });
  document.dispatchEvent(event);
  await event.loader();
  return [document.documentElement, newDocument.documentElement];
}

afterEach(() => {
  dismissToasts();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
  history.replaceState({ index: 0 }, "", "/");
  window.dispatchEvent(new Event("hashchange"));
  // Flush any dangling { once: true } astro:after-swap listener and reset sidebarTop.
  document.dispatchEvent(new Event("astro:after-swap"));
  document.documentElement.removeAttribute("data-navigating");
  document.documentElement.removeAttribute("data-skip-nav-motion");
  document.documentElement.removeAttribute("data-side-motion");
  mockedPreloadBagImage.mockClear();
  vi.restoreAllMocks();
});

it.each([
  ["unchanged tab", "/settings/roasters", "/settings/origins", 54, true],
  ["visible tab change", "/", "/board", 54, false],
  ["scrolled tab change", "/", "/board", -2, true],
] as const)("sets marker motion for both snapshots on %s", async (_, from, to, top, skip) => {
  for (const root of await prepare(from, to, top)) {
    expect(root.hasAttribute("data-skip-nav-motion")).toBe(skip);
  }
});

it("clears data-navigating and motion attributes and shows a deduplicated error toast when offline loader throws", async () => {
  vi.useFakeTimers();
  mountToastHost();
  const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
  const navFailed = vi.fn();
  const unsubscribe = onNavFailed(navFailed);
  try {
    document.documentElement.setAttribute("data-skip-nav-motion", "");
    document.documentElement.setAttribute("data-side-motion", "");

    let rejectLoader!: (err: unknown) => void;
    const controller = new AbortController();
    const event = Object.assign(new Event("astro:before-preparation", { cancelable: true }), {
      from: new URL("/", "https://offroast.app"),
      to: new URL("/board", "https://offroast.app"),
      newDocument: undefined,
      signal: controller.signal,
      loader: () =>
        new Promise<void>((_resolve, reject) => {
          rejectLoader = reject;
        }),
    });

    document.dispatchEvent(event);
    const pending = event.loader();
    vi.advanceTimersByTime(600);
    expect(document.documentElement.hasAttribute("data-navigating")).toBe(true);

    rejectLoader(new TypeError("Failed to fetch"));
    await Promise.resolve();

    expect(event.defaultPrevented).toBe(true);
    expect(document.documentElement.hasAttribute("data-navigating")).toBe(false);
    expect(document.documentElement.hasAttribute("data-skip-nav-motion")).toBe(false);
    expect(document.documentElement.hasAttribute("data-side-motion")).toBe(false);
    expect(assign).not.toHaveBeenCalled();
    expect(navFailed).toHaveBeenCalledTimes(1);
    expect(navFailed.mock.calls[0][0].to.href).toBe("https://offroast.app/board");

    const toasts = document.querySelectorAll<HTMLLIElement>("[data-toast]");
    expect(toasts).toHaveLength(1);
    expect(toasts[0].dataset.toastId).toBe("nav-offline");
    expect(toasts[0].classList.contains("offroast-toast-error")).toBe(true);
    expect(toasts[0].querySelector("[data-toast-description]")?.textContent).toBe(NETWORK_ERROR);
    expect(toasts[0].querySelector("[data-toast-action]")).toBeNull();

    // Repeated offline clicks abort the prior held transition and replace the existing nav-offline toast instead of stacking.
    controller.abort();
    await pending;

    const retryController = new AbortController();
    const retry = Object.assign(new Event("astro:before-preparation", { cancelable: true }), {
      from: new URL("/", "https://offroast.app"),
      to: new URL("/stats", "https://offroast.app"),
      newDocument: undefined,
      signal: retryController.signal,
      loader: () => Promise.reject(new TypeError("Failed to fetch")),
    });
    document.dispatchEvent(retry);
    const retryPending = retry.loader();
    await Promise.resolve();
    expect(document.querySelectorAll("[data-toast]")).toHaveLength(1);
    expect(navFailed).toHaveBeenCalledTimes(2);
    expect(navFailed.mock.calls[1][0].to.href).toBe("https://offroast.app/stats");
    retryController.abort();
    await retryPending;
  } finally {
    unsubscribe();
  }
});

it("consolidates a queued post-mutation toast with a Retry action and emits offroast:nav-failed on offline failure", async () => {
  mountToastHost();
  const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
  const navFailed = vi.fn();
  const unsubscribe = onNavFailed(navFailed);
  try {
    queueToast({ message: "Ethiopia opened." });
    saveScroll();
    document.documentElement.setAttribute("data-skip-nav-motion", "");
    document.documentElement.setAttribute("data-side-motion", "");

    const controller = new AbortController();
    const event = Object.assign(new Event("astro:before-preparation", { cancelable: true }), {
      from: new URL("/", "https://offroast.app"),
      to: new URL("/settings", "https://offroast.app"),
      newDocument: document,
      signal: controller.signal,
      loader: async () => {
        event.preventDefault();
      },
    });

    document.dispatchEvent(event);
    const pending = event.loader();
    await Promise.resolve();

    expect(event.defaultPrevented).toBe(true);
    expect(document.documentElement.hasAttribute("data-navigating")).toBe(false);
    expect(document.documentElement.hasAttribute("data-skip-nav-motion")).toBe(false);
    expect(document.documentElement.hasAttribute("data-side-motion")).toBe(false);
    expect(assign).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("offroast-toast")).toBeNull();
    expect(sessionStorage.getItem("bag-actions-scroll")).toBeNull();
    expect(navFailed).toHaveBeenCalledTimes(1);
    expect(navFailed.mock.calls[0][0].to.href).toBe("https://offroast.app/settings");

    const toasts = [...document.querySelectorAll<HTMLLIElement>("[data-toast]")];
    expect(toasts).toHaveLength(1);
    expect(toasts[0].dataset.toastId).toBe("nav-offline");
    expect(toasts[0].classList.contains("offroast-toast-open")).toBe(true);
    expect(toasts[0].querySelector("[data-toast-title]")?.textContent).toBe("Opened");
    expect(toasts[0].querySelector("[data-toast-description]")?.textContent).toBe(
      "Ethiopia — saved, but couldn’t refresh the page.",
    );

    const retryBtn = toasts[0].querySelector<HTMLButtonElement>("[data-toast-action]");
    expect(retryBtn?.textContent).toBe("Retry");
    retryBtn?.click();
    expect(assign).toHaveBeenCalledWith("/settings");

    controller.abort();
    await pending;
  } finally {
    unsubscribe();
  }
});

it("keeps Undo beside a separate Retry toast when the refresh fails", async () => {
  mountToastHost();
  queueToast({ message: "Deleted Kii AA.", undo: { type: "restore", id: 7 } });

  const controller = new AbortController();
  const event = Object.assign(new Event("astro:before-preparation", { cancelable: true }), {
    from: new URL("/bags/7", "https://offroast.app"),
    to: new URL("/all", "https://offroast.app"),
    newDocument: undefined,
    signal: controller.signal,
    loader: () => Promise.reject(new TypeError("Failed to fetch")),
  });
  document.dispatchEvent(event);
  const pending = event.loader();
  await Promise.resolve();

  const buttons = [...document.querySelectorAll("[data-toast-action]")].map((button) => button.textContent);
  expect(buttons.sort()).toEqual(["Retry", "Undo"]);

  controller.abort();
  await pending;
});

it("retries same-page post-mutation refresh via reload when Retry is clicked", async () => {
  mountToastHost();
  const reload = vi.spyOn(location, "reload").mockImplementation(() => {});
  queueToast({ message: "Roast date saved." });

  const controller = new AbortController();
  const event = Object.assign(new Event("astro:before-preparation", { cancelable: true }), {
    from: new URL("/", "https://offroast.app"),
    to: new URL("/", "https://offroast.app"),
    newDocument: undefined,
    signal: controller.signal,
    loader: () => Promise.reject(new TypeError("Failed to fetch")),
  });

  document.dispatchEvent(event);
  const pending = event.loader();
  await Promise.resolve();

  const toasts = [...document.querySelectorAll<HTMLLIElement>("[data-toast]")];
  expect(toasts).toHaveLength(1);
  expect(toasts[0].querySelector("[data-toast-title]")?.textContent).toBe("Roast date saved.");
  expect(toasts[0].querySelector("[data-toast-description]")?.textContent).toBe(
    "Saved, but couldn’t refresh the page.",
  );

  toasts[0].querySelector<HTMLButtonElement>("[data-toast-action]")?.click();
  expect(reload).toHaveBeenCalledTimes(1);

  controller.abort();
  await pending;
});

it("does not show an offline error toast or emit nav-failed when Astro calls preventDefault for a loaded non-ClientRouter page", async () => {
  mountToastHost();
  const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
  const navFailed = vi.fn();
  const unsubscribe = onNavFailed(navFailed);
  try {
    const fetched = document.implementation.createHTMLDocument();

    const event = Object.assign(new Event("astro:before-preparation", { cancelable: true }), {
      from: new URL("/", "https://offroast.app"),
      to: new URL("/guidelines", "https://offroast.app"),
      newDocument: document,
      signal: new AbortController().signal,
      loader: async () => {
        event.newDocument = fetched;
        event.preventDefault();
      },
    });

    document.dispatchEvent(event);
    await event.loader();

    expect(event.defaultPrevented).toBe(true);
    expect(document.querySelectorAll("[data-toast]")).toHaveLength(0);
    expect(assign).not.toHaveBeenCalled();
    expect(navFailed).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
  }
});

it("suppresses error toast, nav-failed, and fallback navigation when the load signal is aborted", async () => {
  mountToastHost();
  const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
  const navFailed = vi.fn();
  const unsubscribe = onNavFailed(navFailed);
  try {
    queueToast({ message: "Ethiopia opened." });

    const thrownAbort = new AbortController();
    const thrownEvent = Object.assign(new Event("astro:before-preparation", { cancelable: true }), {
      from: new URL("/", "https://offroast.app"),
      to: new URL("/board", "https://offroast.app"),
      newDocument: undefined,
      signal: thrownAbort.signal,
      loader: async () => {
        thrownAbort.abort();
        throw new DOMException("Aborted", "AbortError");
      },
    });
    document.dispatchEvent(thrownEvent);
    await thrownEvent.loader();

    const cancelledAbort = new AbortController();
    const cancelledEvent = Object.assign(new Event("astro:before-preparation", { cancelable: true }), {
      from: new URL("/", "https://offroast.app"),
      to: new URL("/settings", "https://offroast.app"),
      newDocument: undefined,
      signal: cancelledAbort.signal,
      loader: async () => {
        cancelledAbort.abort();
        cancelledEvent.preventDefault();
      },
    });
    document.dispatchEvent(cancelledEvent);
    await cancelledEvent.loader();

    expect(document.querySelectorAll("[data-toast]")).toHaveLength(0);
    expect(assign).not.toHaveBeenCalled();
    expect(navFailed).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("offroast-toast")).not.toBeNull();
  } finally {
    unsubscribe();
  }
});

it("falls back to location.assign when no toast host exists", async () => {
  const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
  saveScroll();

  const event = Object.assign(new Event("astro:before-preparation", { cancelable: true }), {
    from: new URL("/help", "https://offroast.app"),
    to: new URL("/pricing", "https://offroast.app"),
    newDocument: undefined,
    signal: new AbortController().signal,
    loader: () => Promise.reject(new TypeError("Failed to fetch")),
  });

  document.dispatchEvent(event);
  await event.loader();

  expect(event.defaultPrevented).toBe(true);
  expect(sessionStorage.getItem("bag-actions-scroll")).toBeNull();
  expect(assign).toHaveBeenCalledWith("https://offroast.app/pricing");
});

it.each(["/demo", "/demo/"])(
  "falls back to location.assign when navigating to %s even with a toast host",
  async (demoPath) => {
    mountToastHost();
    const assign = vi.spyOn(location, "assign").mockImplementation(() => {});

    const event = Object.assign(new Event("astro:before-preparation", { cancelable: true }), {
      from: new URL("/", "https://offroast.app"),
      to: new URL(demoPath, "https://offroast.app"),
      newDocument: undefined,
      signal: new AbortController().signal,
      loader: () => Promise.reject(new TypeError("Failed to fetch")),
    });

    document.dispatchEvent(event);
    await event.loader();

    expect(event.defaultPrevented).toBe(true);
    expect(document.querySelectorAll("[data-toast]")).toHaveLength(0);
    expect(assign).toHaveBeenCalledWith(`https://offroast.app${demoPath}`);
  },
);

it("clears motion attributes with no unhandled rejection when viewTransition.finished rejects", async () => {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  try {
    document.documentElement.setAttribute("data-skip-nav-motion", "");
    document.documentElement.setAttribute("data-side-motion", "");

    let rejectFinished!: (err: unknown) => void;
    const finished = new Promise<void>((_resolve, reject) => {
      rejectFinished = reject;
    });

    const event = Object.assign(new Event("astro:before-swap"), {
      from: new URL("/", "https://offroast.app"),
      to: new URL("/board", "https://offroast.app"),
      navigationType: "push",
      sourceElement: undefined,
      viewTransition: {
        skipTransition: vi.fn(),
        finished,
      },
    });

    document.dispatchEvent(event);
    rejectFinished(new DOMException("Transition was skipped", "AbortError"));

    await vi.waitFor(() => {
      expect(document.documentElement.hasAttribute("data-skip-nav-motion")).toBe(false);
      expect(document.documentElement.hasAttribute("data-side-motion")).toBe(false);
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(unhandled).not.toHaveBeenCalled();
  } finally {
    process.off("unhandledRejection", unhandled);
  }
});

it("clears navigating state, motion attributes, and timer when event.signal aborts", async () => {
  vi.useFakeTimers();
  document.documentElement.setAttribute("data-skip-nav-motion", "");
  document.documentElement.setAttribute("data-side-motion", "");

  const controller = new AbortController();
  let resolveLoader!: () => void;
  const newDocument = document.implementation.createHTMLDocument();
  const event = Object.assign(new Event("astro:before-preparation", { cancelable: true }), {
    from: new URL("/", "https://offroast.app"),
    to: new URL("/board", "https://offroast.app"),
    newDocument,
    signal: controller.signal,
    loader: () =>
      new Promise<void>((resolve) => {
        resolveLoader = resolve;
      }),
  });

  document.dispatchEvent(event);
  const pending = event.loader();
  vi.advanceTimersByTime(600);
  expect(document.documentElement.hasAttribute("data-navigating")).toBe(true);

  controller.abort();

  expect(document.documentElement.hasAttribute("data-navigating")).toBe(false);
  expect(document.documentElement.hasAttribute("data-skip-nav-motion")).toBe(false);
  expect(document.documentElement.hasAttribute("data-side-motion")).toBe(false);

  resolveLoader();
  await pending;

  expect(document.documentElement.hasAttribute("data-navigating")).toBe(false);
  expect(document.documentElement.hasAttribute("data-skip-nav-motion")).toBe(false);
  expect(document.documentElement.hasAttribute("data-side-motion")).toBe(false);
  expect(mockedPreloadBagImage).not.toHaveBeenCalled();
});

it("invokes preloadBagImage when the incoming document has an image preload link", async () => {
  document.body.innerHTML = header("/");
  makeVisible(document.querySelector("[data-nav-marker]")!);
  const newDocument = document.implementation.createHTMLDocument();
  newDocument.head.innerHTML = `<link rel="preload" as="image" href="/api/bags/42/image" />`;
  newDocument.body.innerHTML = header("/bags/42");

  const event = Object.assign(new Event("astro:before-preparation"), {
    from: new URL("/", "https://offroast.app"),
    to: new URL("/bags/42", "https://offroast.app"),
    newDocument,
    signal: new AbortController().signal,
    loader: async () => {},
  });

  document.dispatchEvent(event);
  await event.loader();

  expect(mockedPreloadBagImage).toHaveBeenCalledOnce();
  expect(mockedPreloadBagImage).toHaveBeenCalledWith("/api/bags/42/image");
});

it("keeps data-side-motion when sticky sidebar stays put and removes it when sidebarTop jumps", async () => {
  const mountSidebar = (href: string, sideTop: number) => {
    document.body.innerHTML = `<nav data-side-nav><a aria-current="page" href="${href}"><span data-side-marker></span></a></nav>`;
    makeVisible(document.querySelector("[data-side-nav]")!, new DOMRect(0, sideTop, 200, 300));
    makeVisible(document.querySelector("[data-side-marker]")!, new DOMRect(0, sideTop + 20, 4, 24));
  };

  // 1. Sidebar stays within 1px -> data-side-motion stays set.
  mountSidebar("/help/getting-started", 64);
  const nextDocStable = document.implementation.createHTMLDocument();
  nextDocStable.body.innerHTML = `<nav data-side-nav><a aria-current="page" href="/help/backup"><span data-side-marker></span></a></nav>`;

  const stablePrep = Object.assign(new Event("astro:before-preparation"), {
    from: new URL("/help/getting-started", "https://offroast.app"),
    to: new URL("/help/backup", "https://offroast.app"),
    newDocument: nextDocStable,
    signal: new AbortController().signal,
    loader: async () => {},
  });
  document.dispatchEvent(stablePrep);
  await stablePrep.loader();
  expect(document.documentElement.hasAttribute("data-side-motion")).toBe(true);
  expect(nextDocStable.documentElement.hasAttribute("data-side-motion")).toBe(true);

  mountSidebar("/help/backup", 64.5);
  document.dispatchEvent(new Event("astro:after-swap"));
  expect(document.documentElement.hasAttribute("data-side-motion")).toBe(true);

  // 2. Sidebar shifts by more than 1px -> data-side-motion is removed.
  mountSidebar("/help/getting-started", 64);
  const nextDocJump = document.implementation.createHTMLDocument();
  nextDocJump.body.innerHTML = `<nav data-side-nav><a aria-current="page" href="/help/backup"><span data-side-marker></span></a></nav>`;

  const jumpPrep = Object.assign(new Event("astro:before-preparation"), {
    from: new URL("/help/getting-started", "https://offroast.app"),
    to: new URL("/help/backup", "https://offroast.app"),
    newDocument: nextDocJump,
    signal: new AbortController().signal,
    loader: async () => {},
  });
  document.dispatchEvent(jumpPrep);
  await jumpPrep.loader();
  expect(document.documentElement.hasAttribute("data-side-motion")).toBe(true);

  mountSidebar("/help/backup", 120);
  document.dispatchEvent(new Event("astro:after-swap"));
  expect(document.documentElement.hasAttribute("data-side-motion")).toBe(false);
});

it("calls viewTransition.skipTransition() on instant cross-section navigations and resets instant afterward", async () => {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  try {
    // "/" (app section) -> "/help" (help section) produces pageMotion === "none", setting instant = true.
    await prepare("/", "/help", 54);

    const { viewTransition } = dispatchBeforeSwap({
      from: "/",
      to: "/help",
      viewTransition: {
        ready: Promise.reject(new DOMException("Transition skipped", "AbortError")),
        skipTransition: vi.fn(),
        finished: Promise.resolve(),
      },
    });
    expect(viewTransition.skipTransition).toHaveBeenCalledOnce();
    document.dispatchEvent(new Event("astro:after-swap"));

    // A follow-up swap without instant must not call skipTransition.
    const { viewTransition: nextTransition } = dispatchBeforeSwap({ from: "/help", to: "/help/backup" });
    expect(nextTransition.skipTransition).not.toHaveBeenCalled();
    document.dispatchEvent(new Event("astro:after-swap"));

    await new Promise((r) => setTimeout(r, 20));
    expect(unhandled).not.toHaveBeenCalled();
  } finally {
    process.off("unhandledRejection", unhandled);
  }
});

it("restores bag table scrollLeft on astro:after-swap for same-path updates", () => {
  document.body.innerHTML = `<div id="scroller"><table data-bag-table></table></div>`;
  const beforeScroller = document.getElementById("scroller")!;
  beforeScroller.scrollLeft = 180;

  dispatchBeforeSwap({ from: "/all?q=a", to: "/all?q=b", navigationType: "push" });

  document.body.innerHTML = `<div id="scroller"><table data-bag-table></table></div>`;
  const afterScroller = document.getElementById("scroller")!;
  expect(afterScroller.scrollLeft).toBe(0);

  document.dispatchEvent(new Event("astro:after-swap"));

  expect(afterScroller.scrollLeft).toBe(180);
});

it("focuses the spending year control or #spending section on same-path #spending hash navigation", () => {
  // 1. Focuses active spend control inside #spending when present.
  dispatchBeforeSwap({ from: "/stats", to: "/stats#spending", navigationType: "push" });
  document.body.innerHTML = `
    <main id="main-content" tabindex="-1"></main>
    <section id="spending" tabindex="-1">
      <div data-spend-years><a href="/stats?year=2026#spending" aria-current="page">2026</a></div>
    </section>
  `;
  const yearControl = document.querySelector<HTMLElement>("[data-spend-years] [aria-current]")!;
  const controlFocus = vi.spyOn(yearControl, "focus");
  document.dispatchEvent(new Event("astro:after-swap"));
  expect(controlFocus).toHaveBeenCalledWith({ preventScroll: true });
  expect(document.activeElement).toBe(yearControl);

  // 2. Falls back to #spending itself when no spend control exists.
  dispatchBeforeSwap({ from: "/stats", to: "/stats#spending", navigationType: "push" });
  document.body.innerHTML = `
    <main id="main-content" tabindex="-1"></main>
    <section id="spending" tabindex="-1"></section>
  `;
  const spending = document.getElementById("spending")!;
  const sectionFocus = vi.spyOn(spending, "focus");
  document.dispatchEvent(new Event("astro:after-swap"));
  expect(sectionFocus).toHaveBeenCalledWith({ preventScroll: true });
  expect(document.activeElement).toBe(spending);

  // 3. Other hashes return early without moving focus to #main-content.
  dispatchBeforeSwap({ from: "/stats", to: "/stats#roasters", navigationType: "push" });
  document.body.innerHTML = `<main id="main-content" tabindex="-1"></main><section id="roasters" tabindex="-1"></section>`;
  const main = document.getElementById("main-content")!;
  const mainFocus = vi.spyOn(main, "focus");
  document.dispatchEvent(new Event("astro:after-swap"));
  expect(mainFocus).not.toHaveBeenCalled();
});

it("applies the astro:after-swap focus precedence chain from filter input down to #main-content", () => {
  // Level 1: focused [data-autosubmit] filter input wins over lower fallbacks.
  document.body.innerHTML = `<form data-autosubmit><input name="q" value="eth" /></form>`;
  const oldInput = document.querySelector<HTMLInputElement>("input[name='q']")!;
  oldInput.focus();
  dispatchBeforeSwap({ from: "/all?q=e", to: "/all?q=eth", navigationType: "push" });

  document.body.innerHTML = `
    <form data-autosubmit><input name="q" value="eth" /></form>
    <nav data-queue-tabs><a href="/all?q=eth" aria-current="page">All</a></nav>
    <main id="main-content" tabindex="-1"></main>
  `;
  document.dispatchEvent(new Event("astro:after-swap"));
  expect(document.activeElement).toBe(document.querySelector("input[name='q']"));

  // Level 2: visible link matching saved href wins on history traversal.
  history.replaceState({ index: 10 }, "", "/");
  window.dispatchEvent(new Event("hashchange"));
  document.body.innerHTML = `<a href="/bags/7"><span>Ethiopia</span></a>`;
  const sourceSpan = document.querySelector("span")!;
  dispatchBeforeSwap({ from: "/", to: "/bags/7", navigationType: "push", sourceElement: sourceSpan });
  history.replaceState({ index: 11 }, "", "/bags/7");
  document.dispatchEvent(new Event("astro:after-swap"));

  history.replaceState({ index: 10 }, "", "/");
  dispatchBeforeSwap({ from: "/bags/7", to: "/", navigationType: "traverse" });
  document.body.innerHTML = `
    <a data-hidden-link href="/bags/7">Hidden</a>
    <a data-visible-link href="/bags/7">Visible</a>
    <main id="main-content" tabindex="-1"></main>
  `;
  const hiddenLink = document.querySelector<HTMLElement>("[data-hidden-link]")!;
  const visibleLinkEl = document.querySelector<HTMLElement>("[data-visible-link]")!;
  makeHidden(hiddenLink);
  makeVisible(visibleLinkEl);
  document.dispatchEvent(new Event("astro:after-swap"));
  expect(document.activeElement).toBe(visibleLinkEl);

  // Level 3: [data-queue-tabs] [aria-current] wins on same-path search change when no filter/link matches.
  dispatchBeforeSwap({ from: "/?view=open", to: "/?view=sealed", navigationType: "push" });
  document.body.innerHTML = `
    <nav data-queue-tabs><a href="/?view=sealed" aria-current="page">Sealed</a></nav>
    <main id="main-content" tabindex="-1"></main>
  `;
  document.dispatchEvent(new Event("astro:after-swap"));
  expect(document.activeElement).toBe(document.querySelector("[data-queue-tabs] [aria-current]"));

  // Level 4: visible [data-side-nav] [aria-current] / [data-side-toggle] wins when leaving /settings or /help/.
  dispatchBeforeSwap({ from: "/settings/account", to: "/settings/roasters", navigationType: "push" });
  document.body.innerHTML = `
    <nav data-side-nav>
      <a data-hidden-side href="/settings/roasters" aria-current="page">Hidden</a>
      <button data-side-toggle type="button">Menu</button>
    </nav>
    <main id="main-content" tabindex="-1"></main>
  `;
  makeHidden(document.querySelector("[data-hidden-side]")!);
  const sideToggle = document.querySelector<HTMLElement>("[data-side-toggle]")!;
  makeVisible(sideToggle);
  document.dispatchEvent(new Event("astro:after-swap"));
  expect(document.activeElement).toBe(sideToggle);

  // Level 5: #main-content is the final fallback when none of the higher-priority targets apply.
  dispatchBeforeSwap({ from: "/", to: "/board", navigationType: "push" });
  document.body.innerHTML = `<main id="main-content" tabindex="-1"></main>`;
  const mainContent = document.getElementById("main-content")!;
  const mainFocus = vi.spyOn(mainContent, "focus");
  document.dispatchEvent(new Event("astro:after-swap"));
  expect(mainFocus).toHaveBeenCalledWith({ preventScroll: true });
  expect(document.activeElement).toBe(mainContent);
});
