import { svelte } from "@sveltejs/vite-plugin-svelte";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { latestMigration } from "./scripts/version.mjs";

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify("1.5.0-test"),
    __APP_COMMIT__: JSON.stringify("0000000"),
    __APP_BUILD__: JSON.stringify("1"),
    __APP_BUILT_AT__: JSON.stringify("2026-01-01T00:00:00.000Z"),
    __DEMO_SCHEMA__: JSON.stringify(latestMigration()),
  },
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
