import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, copyFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import svelte from "@astrojs/svelte";
import tailwindcss from "@tailwindcss/vite";
import { buildInfo, latestMigration } from "./scripts/version.mjs";
import { contentSecurityPolicy, JS_FLAG } from "./src/shared/csp.mjs";
import { BUILD_OUTPUT, CLIENT_DIR, SERVER_DIR } from "./src/integrations/build-output.mjs";
import { moduleGraph } from "./src/integrations/module-graph.mjs";
import { swVersion } from "./src/integrations/sw-version.mjs";

const info = buildInfo();
// The only inline scripts the pages contain: Astro's own, plus the one in Base.astro.
const sha256 = (/** @type {string} */ text) => createHash("sha256").update(text).digest("base64");
const runtime = (/** @type {string} */ file) =>
  import(`@astrojs/runtime/_internal/${file}.prebuilt.js`).then((m) => m.default);
const scripts = await Promise.all(
  ["server/astro-island", "client/load", "client/visible", "client/idle", "client/media", "client/only"].map(runtime),
);
const scriptHashes = [JS_FLAG, ...scripts].map(sha256);

const preview = process.env.PREVIEW_PR ? { pr: process.env.PREVIEW_PR, sha: process.env.PREVIEW_SHA ?? "" } : null;
/** The demo and other static files never reach the middleware, which marks the rest of a preview. */
const unlistedPreview = {
  name: "offroast:unlisted-preview",
  hooks: {
    "astro:build:done": () => appendFile(`${CLIENT_DIR}/_headers`, "\n/*\n  X-Robots-Tag: noindex, nofollow\n"),
  },
};
/** Set only for the live site, so previews and other copies aren't counted. */
const analyticsToken = process.env.ANALYTICS_TOKEN ?? "";
const csp = contentSecurityPolicy(scriptHashes, !!analyticsToken);
const demoCsp = csp.replace("script-src ", "script-src 'wasm-unsafe-eval' ");

const staticSecurityHeaders = {
  name: "offroast:static-security-headers",
  hooks: {
    "astro:build:done": () =>
      appendFile(
        `${CLIENT_DIR}/_headers`,
        [
          "",
          "/demo",
          "  X-Content-Type-Options: nosniff",
          "  X-Frame-Options: DENY",
          "  Referrer-Policy: no-referrer",
          "  Cross-Origin-Opener-Policy: same-origin",
          "  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()",
          `  Content-Security-Policy: ${demoCsp}`,
          "",
          "/guidelines",
          "  X-Content-Type-Options: nosniff",
          "  X-Frame-Options: DENY",
          "  Referrer-Policy: no-referrer",
          "  Cross-Origin-Opener-Policy: same-origin",
          "  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()",
          `  Content-Security-Policy: ${csp}`,
          "",
        ].join("\n"),
      ),
  },
};

/**
 * Astro's ssrMoveAssets moves every asset in the SSR Vite manifest from bundle/ to assets/,
 * including Worker modules (such as sql-wasm.wasm) listed in worker.config.json's manifest.modules.
 * Copy any moved module back so the Worker bundle matches its manifest.
 */
const restoreWorkerModules = {
  name: "offroast:restore-worker-modules",
  hooks: {
    "astro:build:done": async () => {
      const configPath = join(BUILD_OUTPUT, "worker.config.json");
      if (!existsSync(configPath)) return;
      const { manifest } = JSON.parse(await readFile(configPath, "utf8"));
      for (const file of Object.keys(manifest?.modules ?? {})) {
        const target = join(SERVER_DIR, file);
        if (existsSync(target)) continue;
        const moved = join(CLIENT_DIR, file);
        if (!existsSync(moved)) {
          throw new Error(`Worker manifest module "${file}" is missing from both ${SERVER_DIR} and ${CLIENT_DIR}`);
        }
        await mkdir(dirname(target), { recursive: true });
        await copyFile(moved, target);
      }
    },
  },
};

export default defineConfig({
  output: "server",
  site: process.env.SITE_URL,
  adapter: cloudflare({ imageService: "passthrough" }),
  integrations: [
    svelte(),
    moduleGraph(),
    restoreWorkerModules,
    staticSecurityHeaders,
    swVersion(info),
    ...(preview ? [unlistedPreview] : []),
  ],
  vite: {
    plugins: [tailwindcss()],
    // Keeps small page scripts in files, which the content security policy allows.
    build: { assetsInlineLimit: 0 },
    define: {
      __CSP__: JSON.stringify(csp),
      __ANALYTICS_TOKEN__: JSON.stringify(analyticsToken),
      __APP_VERSION__: JSON.stringify(info.version),
      __APP_COMMIT__: JSON.stringify(info.commit),
      __APP_BUILD__: JSON.stringify(info.build),
      __APP_BUILT_AT__: JSON.stringify(info.builtAt),
      __DEMO_SCHEMA__: JSON.stringify(latestMigration()),
      __DEMO_PREVIEW__: JSON.stringify(preview),
    },
  },
  build: { format: "file" },
  devToolbar: { enabled: false },
  prefetch: false,
  session: false,
  security: { checkOrigin: true },
});
