import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import svelte from "@astrojs/svelte";
import tailwindcss from "@tailwindcss/vite";
import { buildInfo } from "./scripts/version.mjs";
import { moduleGraph } from "./src/integrations/module-graph.mjs";

const info = buildInfo();
const preview = process.env.PREVIEW_PR ? { pr: process.env.PREVIEW_PR, sha: process.env.PREVIEW_SHA ?? "" } : null;

export default defineConfig({
  output: "server",
  site: process.env.SITE_URL,
  adapter: cloudflare({ imageService: "passthrough" }),
  integrations: [svelte(), moduleGraph()],
  vite: {
    plugins: [tailwindcss()],
    define: {
      __APP_VERSION__: JSON.stringify(info.version),
      __APP_COMMIT__: JSON.stringify(info.commit),
      __APP_FEATURE__: JSON.stringify(info.feature),
      __APP_CHANGELOG__: JSON.stringify(info.changelog),
      __APP_BUILD__: JSON.stringify(info.build),
      __APP_BUILT_AT__: JSON.stringify(info.builtAt),
      __DEMO_PREVIEW__: JSON.stringify(preview),
    },
  },
  build: { format: "file" },
  devToolbar: { enabled: false },
  prefetch: false,
  session: false,
  security: { checkOrigin: true },
});
