import { afterEach, expect, it } from "vitest";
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
  document.body.replaceChildren();
  document.documentElement.removeAttribute("data-skip-nav-motion");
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
