import { afterEach, expect, it, vi } from "vitest";
import { NETWORK_ERROR } from "../../src/lib/client";
import { dismissToasts, queueToast, saveScroll } from "../../src/lib/toast";
import "../../src/scripts/navigation";

function mountToastHost() {
  document.body.innerHTML = `<section aria-label="Notifications" data-toast-host><ol data-toast-list></ol></section>`;
}

function header(path: string) {
  const href = path.startsWith("/settings") ? "/settings/account" : path;
  return `<header data-site-header><a aria-current="page" href="${href}"><span data-nav-marker></span></a></header>`;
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
  document.documentElement.removeAttribute("data-navigating");
  document.documentElement.removeAttribute("data-skip-nav-motion");
  document.documentElement.removeAttribute("data-side-motion");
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

  const toasts = document.querySelectorAll<HTMLLIElement>("[data-toast]");
  expect(toasts).toHaveLength(1);
  expect(toasts[0].dataset.toastId).toBe("nav-offline");
  expect(toasts[0].classList.contains("offroast-toast-error")).toBe(true);
  expect(toasts[0].querySelector("[data-toast-description]")?.textContent).toBe(NETWORK_ERROR);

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
  retryController.abort();
  await retryPending;
});

it("flushes queued toasts, clears saved scroll, and shows an error toast when loader calls preventDefault on offline failure", async () => {
  mountToastHost();
  const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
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

  const toasts = [...document.querySelectorAll<HTMLLIElement>("[data-toast]")];
  expect(toasts).toHaveLength(2);
  expect(toasts[0].querySelector("[data-toast-title]")?.textContent).toBe("Opened");
  expect(toasts[0].querySelector("[data-toast-description]")?.textContent).toBe("Ethiopia");
  expect(toasts[1].dataset.toastId).toBe("nav-offline");
  expect(toasts[1].querySelector("[data-toast-description]")?.textContent).toBe(NETWORK_ERROR);

  controller.abort();
  await pending;
});

it("does not show an offline error toast when Astro calls preventDefault for a loaded non-ClientRouter page", async () => {
  mountToastHost();
  const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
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
});

it("suppresses error toast and fallback navigation when the load signal is aborted", async () => {
  mountToastHost();
  const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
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
  expect(sessionStorage.getItem("offroast-toast")).not.toBeNull();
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
