import { svelte } from "@sveltejs/vite-plugin-svelte";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "server", include: ["test/*.test.ts"], environment: "node" } },
      {
        plugins: [svelte()],
        resolve: {
          conditions: ["browser"],
          alias: { "astro:actions": fileURLToPath(new URL("./test/helpers/astro-actions.ts", import.meta.url)) },
        },
        test: { name: "ui", include: ["test/ui/**/*.test.ts"], environment: "happy-dom" },
      },
    ],
  },
});
