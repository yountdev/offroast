import { readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { CLIENT_DIR } from "./build-output.mjs";

export const MODULE_GRAPH = "module-graph.json";
export const DEMO_ASSETS = "demo-assets.json";

// Static `import … from "./x.js"`, `import "./x.js"` and `export … from "./x.js"`. Dynamic `import("./x.js")` loads later on purpose.
const STATIC_IMPORT = /(?:^|[;}\n])\s*(?:import|export)\s*(?:[^"'();]*?\bfrom\s*)?["']\.\/([\w.-]+\.js)["']/g;
const DYNAMIC_IMPORT = /\bimport\s*\(\s*["'`]\.\/([\w.-]+\.js)["'`]\s*\)/g;
const CSS_FILENAME = /[\w.-]+\.css/g;
const EXCLUDED_DEMO_ASSET = /^Rewind(?:Deck|Unavailable)(?:-[\w-]+)?\.[\w-]+\.(?:js|css)$/;

/** @param {string} code */
export function staticImports(code) {
  return [...new Set([...code.matchAll(STATIC_IMPORT)].map((m) => m[1]))];
}

/** @param {string} code */
export function dynamicImports(code) {
  return [...new Set([...code.matchAll(DYNAMIC_IMPORT)].map((m) => m[1]))];
}

/**
 * @param {object} options
 * @param {string} options.demo
 * @param {Record<string, string[]>} options.staticGraph
 * @param {Record<string, string[]>} options.dynamicGraph
 * @param {Record<string, string[]>} [options.chunkCss]
 * @param {string[]} [options.htmlCss]
 * @param {string} [options.base]
 */
export function buildDemoManifest({ demo, staticGraph, dynamicGraph, chunkCss = {}, htmlCss = [], base = "/_astro/" }) {
  const jsFiles = new Set([demo]);
  for (const file of jsFiles) {
    for (const dep of [...(staticGraph[file] ?? []), ...(dynamicGraph[file] ?? [])]) {
      if (!EXCLUDED_DEMO_ASSET.test(dep)) jsFiles.add(dep);
    }
  }
  const assets = new Set();
  for (const file of jsFiles) {
    assets.add(`${base}${file}`);
    for (const css of chunkCss[file] ?? []) {
      if (!EXCLUDED_DEMO_ASSET.test(css)) assets.add(`${base}${css}`);
    }
  }
  for (const css of htmlCss) {
    if (!EXCLUDED_DEMO_ASSET.test(css)) assets.add(`${base}${css}`);
  }
  return [...assets].sort();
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
        const allFiles = await readdir(dir);
        const files = allFiles.filter((f) => f.endsWith(".js"));
        const cssFiles = new Set(allFiles.filter((f) => f.endsWith(".css")));
        /** @type {Record<string, string[]>} */
        const graph = {};
        /** @type {Record<string, string[]>} */
        const dynamicGraph = {};
        /** @type {Record<string, string[]>} */
        const chunkCss = {};
        for (const file of files) {
          const code = await readFile(dir + file, "utf8");
          const imports = staticImports(code);
          if (imports.length) graph[file] = imports;
          const dynamics = dynamicImports(code);
          if (dynamics.length) dynamicGraph[file] = dynamics;
          if (cssFiles.size) {
            const css = [...new Set([...code.matchAll(CSS_FILENAME)].map((m) => m[0]).filter((c) => cssFiles.has(c)))];
            if (css.length) chunkCss[file] = css;
          }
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
            new RegExp(`<link rel="stylesheet" href="(${escapedBase}RewindDeck(?:-[\\w-]+)?\\.[\\w-]+\\.css)"\\s*/?>`),
            '<meta name="demo-rewind-css" content="$1">',
          );
          const htmlCss = [
            ...html.matchAll(new RegExp(`<link rel="stylesheet" href="${escapedBase}([\\w.-]+\\.css)"\\s*/?>`, "g")),
          ].map((m) => m[1]);
          const manifest = buildDemoManifest({ demo, staticGraph: graph, dynamicGraph, chunkCss, htmlCss, base });
          await writeFile(new URL(DEMO_ASSETS, root), JSON.stringify(manifest));
          const chunks = new Set([demo]);
          for (const file of chunks) for (const dep of graph[file] ?? []) chunks.add(dep);
          const links = [...chunks].map((file) => `<link rel="modulepreload" href="${base}${file}">`).join("");
          await writeFile(page, html.replace("</head>", links + "</head>"));
          logger.info(`Wrote ${manifest.length} demo offline assets to ${DEMO_ASSETS}.`);
        }
        logger.info(`Wrote the import graph for ${files.length} client chunks.`);
      },
    },
  };
}
