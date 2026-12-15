import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import svelte from "@astrojs/svelte";
import tailwindcss from "@tailwindcss/vite";
import { build } from "vite";
import { buildInfo } from "./scripts/version.mjs";

const INLINE_QUERY = "?inline-script";

// Bundles a module into a classic script string, for <script is:inline> that must run before first paint.
function inlineScript() {
  return {
    name: "inline-script",
    enforce: "pre",
    async load(id) {
      if (!id.endsWith(INLINE_QUERY)) return;
      const entry = id.slice(0, -INLINE_QUERY.length);
      const result = await build({
        configFile: false,
        logLevel: "silent",
        build: { write: false, minify: true, lib: { entry, formats: ["iife"], name: "inlineScript" } },
      });
      const output = (Array.isArray(result) ? result[0] : result).output;
      for (const file of output) if (file.type === "chunk") for (const dep of file.moduleIds) this.addWatchFile(dep);
      return `export default ${JSON.stringify(output[0].code.trim())};`;
    },
  };
}

const info = buildInfo();

export default defineConfig({
  output: "server",
  site: process.env.SITE_URL,
  adapter: cloudflare({ imageService: "passthrough" }),
  integrations: [svelte()],
  vite: {
    plugins: [tailwindcss(), inlineScript()],
    define: {
      __APP_VERSION__: JSON.stringify(info.version),
      __APP_COMMIT__: JSON.stringify(info.commit),
      __APP_BUILT_AT__: JSON.stringify(info.builtAt),
    },
  },
  devToolbar: { enabled: false },
  session: false,
  security: { checkOrigin: true },
});
