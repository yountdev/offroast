import { afterEach, expect, it, vi } from "vitest";
import "../../src/scripts/navigation";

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

it("clears data-navigating and motion attributes when offline loader throws", async () => {
  vi.useFakeTimers();
  document.documentElement.setAttribute("data-skip-nav-motion", "");
  document.documentElement.setAttribute("data-side-motion", "");

  let rejectLoader!: (err: unknown) => void;
  const event = Object.assign(new Event("astro:before-preparation", { cancelable: true }), {
    from: new URL("/", "https://offroast.app"),
    to: new URL("/board", "https://offroast.app"),
    newDocument: undefined,
    signal: new AbortController().signal,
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
  await pending;

  expect(event.defaultPrevented).toBe(true);
  expect(document.documentElement.hasAttribute("data-navigating")).toBe(false);
  expect(document.documentElement.hasAttribute("data-skip-nav-motion")).toBe(false);
  expect(document.documentElement.hasAttribute("data-side-motion")).toBe(false);
});

it("clears data-navigating and motion attributes when loader calls preventDefault on offline failure", async () => {
  document.documentElement.setAttribute("data-skip-nav-motion", "");
  document.documentElement.setAttribute("data-side-motion", "");

  const event = Object.assign(new Event("astro:before-preparation", { cancelable: true }), {
    from: new URL("/", "https://offroast.app"),
    to: new URL("/settings", "https://offroast.app"),
    newDocument: undefined,
    signal: new AbortController().signal,
    loader: async () => {
      event.preventDefault();
    },
  });

  document.dispatchEvent(event);
  await event.loader();

  expect(event.defaultPrevented).toBe(true);
  expect(document.documentElement.hasAttribute("data-navigating")).toBe(false);
  expect(document.documentElement.hasAttribute("data-skip-nav-motion")).toBe(false);
  expect(document.documentElement.hasAttribute("data-side-motion")).toBe(false);
});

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
