import { existsSync, readFileSync } from "node:fs";
import svelteRenderer from "@astrojs/svelte/server.js";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { Window } from "happy-dom";
import { afterEach, describe, expect, test, vi } from "vitest";
import { BAG_SPRITE } from "../../src/shared/brand";

vi.mock("cloudflare:workers", () => ({
  env: {
    DB: {
      prepare: () => ({
        bind: () => ({ first: async () => null, all: async () => ({ results: [] }) }),
        first: async () => null,
        all: async () => ({ results: [] }),
      }),
      batch: async (stmts: unknown[]) => stmts.map(() => ({ results: [] })),
    },
    VERIFY_LIMITER: { limit: async () => ({ success: true }) },
  },
}));

async function renderPage(
  modulePath: string,
  options: {
    url: string;
    params?: Record<string, string>;
  },
) {
  vi.stubGlobal("__DEMO_PREVIEW__", null);
  const { default: Component } = await import(/* @vite-ignore */ modulePath);
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/svelte", renderer: svelteRenderer });
  const request = new Request(options.url);
  return container.renderToString(Component, {
    params: options.params,
    locals: { session: null } as never,
    request,
  });
}

function parseHtml(html: string) {
  const window = new Window({ url: "https://offroast.example/" });
  return new window.DOMParser().parseFromString(html, "text/html");
}

afterEach(() => vi.unstubAllGlobals());

describe("landing hero bag sprite preload", () => {
  test("BAG_SPRITE exists on disk and matches the CSS url() in BagArt.astro and RestComparison.astro", () => {
    const diskPath = `public${BAG_SPRITE.split("?")[0]}`;
    expect(existsSync(diskPath), `${diskPath} should exist`).toBe(true);

    const bagArt = readFileSync("src/components/landing/BagArt.astro", "utf8");
    const bagArtMatch = bagArt.match(/\.bag-art\s*\{[^}]*background:\s*url\("([^"]+)"\)/);
    expect(bagArtMatch?.[1]).toBe(BAG_SPRITE);

    const restComparison = readFileSync("src/components/landing/RestComparison.astro", "utf8");
    const frostMaskMatch = restComparison.match(/\.frost\s*\{[^}]*mask:\s*url\("([^"]+)"\)/);
    expect(frostMaskMatch?.[1]).toBe(BAG_SPRITE);
  });

  test("landing routes emit a high-priority image preload link in document head", async () => {
    const routes = [
      { modulePath: "../../src/pages/index.astro", url: "https://offroast.example/", params: undefined },
      {
        modulePath: "../../src/pages/r/[code].astro",
        url: "https://offroast.example/r/reddit",
        params: { code: "reddit" },
      },
    ];

    for (const route of routes) {
      const html = await renderPage(route.modulePath, { url: route.url, params: route.params });
      const doc = parseHtml(html);
      const preload = doc.head.querySelector(`link[rel="preload"][as="image"][href="${BAG_SPRITE}"]`);
      expect(preload, `missing hero bag preload on ${route.url}`).not.toBeNull();
      expect(preload?.getAttribute("type")).toBe("image/webp");
      expect(preload?.getAttribute("fetchpriority")).toBe("high");
    }
  });

  test("non-landing routes do not preload the landing hero bag sprite", async () => {
    const html = await renderPage("../../src/pages/demo.astro", {
      url: "https://offroast.example/demo",
    });
    const doc = parseHtml(html);
    const preload = doc.head.querySelector(`link[rel="preload"][as="image"][href="${BAG_SPRITE}"]`);
    expect(preload).toBeNull();
  });
});
