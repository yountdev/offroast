import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import svelte from "@astrojs/svelte";
import tailwindcss from "@tailwindcss/vite";
import { build } from "vite";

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

export default defineConfig({
  output: "server",
  site: process.env.SITE_URL,
  adapter: cloudflare({ imageService: "passthrough" }),
  integrations: [svelte()],
  vite: { plugins: [tailwindcss(), inlineScript()] },
  session: false,
  security: { checkOrigin: true },
});
