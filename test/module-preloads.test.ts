import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDemoManifest, dynamicImports, staticImports } from "../src/integrations/module-graph.mjs";
import { moduleClosure, preloadTags, withModulePreloads } from "../src/lib/module-preloads";

describe("module graph", () => {
  it("reads static imports and re-exports but not dynamic imports", () => {
    const code =
      'import{a as b}from"./client.A.js";import"./side.B.js";export{c}from"./re.C.js";' +
      'const v=()=>import("./lazy.D.js");import { e } from "./spaced.E.js"';
    expect(staticImports(code)).toEqual(["client.A.js", "side.B.js", "re.C.js", "spaced.E.js"]);
  });

  it("reads dynamic imports with single, double, or template quotes", () => {
    const code =
      'import{a}from"./static.A.js";const b=()=>import("./Board.1.js");' +
      "const c=()=>import('./History.2.js');const d=()=>import(`./Stats.3.js`);const dup=()=>import(`./Board.1.js`);";
    expect(dynamicImports(code)).toEqual(["Board.1.js", "History.2.js", "Stats.3.js"]);
  });

  it("builds a demo manifest from static and dynamic imports while excluding RewindDeck and RewindUnavailable", () => {
    const manifest = buildDemoManifest({
      demo: "Demo.abc.js",
      staticGraph: {
        "Demo.abc.js": ["client.1.js"],
        "Board.2.js": ["shared.3.js"],
        "RewindDeck.4.js": ["rewind-only.5.js"],
        "RewindUnavailable.6.js": ["unavail-only.7.js"],
      },
      dynamicGraph: {
        "Demo.abc.js": ["Board.2.js", "RewindDeck.4.js", "RewindUnavailable.6.js", "zod.8.js"],
        "shared.3.js": ["deep.9.js"],
      },
      chunkCss: {
        "Board.2.js": ["Board.2.css"],
        "RewindDeck.4.js": ["RewindDeck.4.css"],
        "RewindUnavailable.6.js": ["RewindUnavailable.6.css"],
      },
      htmlCss: ["demo.1.css", "Demo.2.css", "RewindDeck.4.css", "RewindDeck-336ef8e8.DszAWXbE.css"],
      base: "/_astro/",
    });

    expect(manifest).toEqual([
      "/_astro/Board.2.css",
      "/_astro/Board.2.js",
      "/_astro/Demo.2.css",
      "/_astro/Demo.abc.js",
      "/_astro/client.1.js",
      "/_astro/deep.9.js",
      "/_astro/demo.1.css",
      "/_astro/shared.3.js",
      "/_astro/zod.8.js",
    ]);
  });

  const graph = {
    "Login.js": ["client.js", "actions.js"],
    "actions.js": ["client.js", "runtime.js"],
    "renderer.js": ["client.js"],
  };

  it("walks the whole graph once, including cycles", () => {
    expect(moduleClosure({ ...graph, "runtime.js": ["actions.js"] }, "/_astro/Login.js").sort()).toEqual([
      "/_astro/actions.js",
      "/_astro/client.js",
      "/_astro/runtime.js",
    ]);
    expect(moduleClosure(graph, "https://elsewhere.example/Login.js")).toEqual([]);
  });

  it("preloads each module once per page", () => {
    const seen = new Set<string>();
    const first = preloadTags(graph, ["/_astro/renderer.js", "/_astro/Login.js", null], seen);
    expect(first.match(/href="[^"]+"/g)).toEqual([
      'href="/_astro/renderer.js"',
      'href="/_astro/client.js"',
      'href="/_astro/Login.js"',
      'href="/_astro/actions.js"',
      'href="/_astro/runtime.js"',
    ]);
    expect(preloadTags(graph, ["/_astro/Login.js", "/_astro/renderer.js"], seen)).toBe("");
  });

  it("lets a script preload its imports without itself", () => {
    const seen = new Set(["/_astro/actions.js"]);
    expect(preloadTags(graph, ["/_astro/actions.js"], seen, { self: false })).toBe(
      '<link rel="modulepreload" href="/_astro/client.js" fetchpriority="low"><link rel="modulepreload" href="/_astro/runtime.js" fetchpriority="low">',
    );
  });

  it("ignores URLs outside /_astro/ even when self is true", () => {
    expect(
      preloadTags(graph, ["https://elsewhere.example/Login.js", '/_astro/"bad".js', "/_astro/ok.js"], new Set()),
    ).toBe('<link rel="modulepreload" href="/_astro/ok.js" fetchpriority="low">');
  });
});

describe("withModulePreloads", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("retries after a failed graph fetch and caches the resolved graph without sharing in-flight fetches", async () => {
    const html = () => new Response("<p>hi</p>", { headers: { "Content-Type": "text/html; charset=utf-8" } });
    vi.stubGlobal(
      "HTMLRewriter",
      class {
        on() {
          return this;
        }
        transform(res: Response) {
          return new Response("transformed", { headers: res.headers });
        }
      },
    );

    const cancel = vi.fn().mockResolvedValue(undefined);
    let resolveFirst!: (res: Response) => void;
    let resolveSecond!: (res: Response) => void;
    const fetch = vi
      .fn<Fetcher["fetch"]>()
      .mockResolvedValueOnce({ ok: false, body: { cancel } } as unknown as Response)
      .mockReturnValueOnce(new Promise((r) => (resolveFirst = r)))
      .mockReturnValueOnce(new Promise((r) => (resolveSecond = r)));
    const assets = { fetch } as unknown as Fetcher;

    expect(await (await withModulePreloads(html(), assets, "https://example.com")).text()).toBe("<p>hi</p>");
    expect(cancel).toHaveBeenCalledOnce();

    const first = withModulePreloads(html(), assets, "https://example.com");
    const second = withModulePreloads(html(), assets, "https://example.com");
    expect(fetch).toHaveBeenCalledTimes(3);

    const payload = JSON.stringify({ "Login.js": ["client.js"] });
    resolveFirst(new Response(payload));
    resolveSecond(new Response(payload));
    expect(await (await first).text()).toBe("transformed");
    expect(await (await second).text()).toBe("transformed");

    expect(await (await withModulePreloads(html(), assets, "https://example.com")).text()).toBe("transformed");
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
