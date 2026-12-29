import { readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { CLIENT_DIR } from "./build-output.mjs";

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
  let base = "/_astro/";
  return {
    name: "offroast:module-graph",
    hooks: {
      "astro:config:done": ({ config }) => {
        root = new URL(`${CLIENT_DIR}/`, config.root);
        assets = new URL(config.build.assets + "/", root);
        base = `${config.base.replace(/\/$/, "")}/${config.build.assets}/`;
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
        // The static demo bypasses the Worker's HTMLRewriter. Start its first screen with the document.
        const demo = files.find((file) => /^Demo\.[\w-]+\.js$/.test(file));
        if (demo) {
          const page = new URL("demo.html", root);
          let html = await readFile(page, "utf8");
          // Defer RewindDeck CSS until the visitor navigates to #/rewind.
          const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          html = html.replace(
            new RegExp(`<link rel="stylesheet" href="(${escapedBase}RewindDeck\\.[\\w-]+\\.css)"\\s*/?>`),
            '<meta name="demo-rewind-css" content="$1">',
          );
          const chunks = new Set([demo]);
          for (const file of chunks) for (const dep of graph[file] ?? []) chunks.add(dep);
          const links = [...chunks].map((file) => `<link rel="modulepreload" href="${base}${file}">`).join("");
          await writeFile(page, html.replace("</head>", links + "</head>"));
        }
        logger.info(`Wrote the import graph for ${files.length} client chunks.`);
      },
    },
  };
}
