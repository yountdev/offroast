import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import svelte from "@astrojs/svelte";
import tailwindcss from "@tailwindcss/vite";
import { buildInfo } from "./scripts/version.mjs";

const info = buildInfo();

export default defineConfig({
  output: "server",
  site: process.env.SITE_URL,
  adapter: cloudflare({ imageService: "passthrough" }),
  integrations: [svelte()],
  vite: {
    plugins: [tailwindcss()],
    define: {
      __APP_VERSION__: JSON.stringify(info.version),
      __APP_COMMIT__: JSON.stringify(info.commit),
      __APP_BUILT_AT__: JSON.stringify(info.builtAt),
    },
  },
  devToolbar: { enabled: false },
  prefetch: { prefetchAll: false },
  session: false,
  security: { checkOrigin: true },
});
