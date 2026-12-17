import { readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export const MODULE_GRAPH = "module-graph.json";

// Static `import … from "./x.js"`, `import "./x.js"` and `export … from "./x.js"`. Dynamic `import("./x.js")` loads later on purpose.
const STATIC_IMPORT = /(?:^|[;}\n])\s*(?:import|export)\s*(?:[^"'();]*?\bfrom\s*)?["']\.\/([\w.-]+\.js)["']/g;

/** @param {string} code */
export function staticImports(code) {
  return [...new Set([...code.matchAll(STATIC_IMPORT)].map((m) => m[1]))];
}

/** Writes each client chunk's static imports, so the Worker can preload a module's whole graph at once. */
export function moduleGraph() {
  /** @type {URL} */
  let root;
  /** @type {URL} */
  let assets;
  return {
    name: "offroast:module-graph",
    hooks: {
      "astro:config:done": ({ config }) => {
        root = config.build.client;
        assets = new URL(config.build.assets + "/", root);
      },
      "astro:build:done": async ({ logger }) => {
        const dir = fileURLToPath(assets);
        const files = (await readdir(dir)).filter((f) => f.endsWith(".js"));
        /** @type {Record<string, string[]>} */
        const graph = {};
        for (const file of files) {
          const imports = staticImports(await readFile(dir + file, "utf8"));
          if (imports.length) graph[file] = imports;
        }
        await writeFile(new URL(MODULE_GRAPH, root), JSON.stringify(graph));
        logger.info(`Wrote the import graph for ${files.length} client chunks.`);
      },
    },
  };
}
