import { describe, expect, it } from "vitest";
import { staticImports } from "../src/integrations/module-graph.mjs";
import { moduleClosure, preloadTags } from "../src/lib/module-preloads";

describe("module graph", () => {
  it("reads static imports and re-exports but not dynamic imports", () => {
    const code =
      'import{a as b}from"./client.A.js";import"./side.B.js";export{c}from"./re.C.js";' +
      'const v=()=>import("./lazy.D.js");import { e } from "./spaced.E.js"';
    expect(staticImports(code)).toEqual(["client.A.js", "side.B.js", "re.C.js", "spaced.E.js"]);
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
});
