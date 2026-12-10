import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import svelte from "@astrojs/svelte";

export default defineConfig({
  output: "server",
  site: "https://coffee.example.com",
  adapter: cloudflare({ imageService: "passthrough" }),
  integrations: [svelte()],
  session: false,
  security: { checkOrigin: true },
});
