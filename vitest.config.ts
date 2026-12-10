import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "server", include: ["test/*.test.ts"], environment: "node" } },
      {
        plugins: [svelte()],
        resolve: { conditions: ["browser"] },
        test: { name: "ui", include: ["test/ui/**/*.test.ts"], environment: "happy-dom" },
      },
    ],
  },
});
