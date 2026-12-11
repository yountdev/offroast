import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import svelte from "@astrojs/svelte";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  output: "server",
  site: process.env.SITE_URL || "https://coffee.example.com",
  adapter: cloudflare({ imageService: "passthrough" }),
  integrations: [svelte()],
  vite: { plugins: [tailwindcss()] },
  session: false,
  security: { checkOrigin: true },
});
