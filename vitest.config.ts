import astroSvelte from "@astrojs/svelte";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { fileURLToPath } from "node:url";
import { getViteConfig } from "astro/config";
import { defineConfig } from "vitest/config";
import { latestMigration } from "./scripts/version.mjs";

const define = {
  __APP_VERSION__: JSON.stringify("1.5.0-test"),
  __APP_COMMIT__: JSON.stringify("0000000"),
  __APP_BUILD__: JSON.stringify("1"),
  __APP_BUILT_AT__: JSON.stringify("2026-01-01T00:00:00.000Z"),
  __DEMO_SCHEMA__: JSON.stringify(latestMigration()),
  __DEMO_PREVIEW__: "null",
};

/** Renders .astro files without the Cloudflare adapter, which would start a Workers runtime. */
const astro = getViteConfig(
  {
    define: { ...define, __ANALYTICS_TOKEN__: '""' },
    test: { name: "astro", include: ["test/astro/*.test.ts"], environment: "node" },
  },
  {
    configFile: false,
    output: "server",
    logLevel: "silent",
    integrations: [astroSvelte()],
    adapter: {
      name: "test",
      hooks: {
        "astro:config:done": ({ setAdapter }) =>
          setAdapter({
            name: "test",
            entrypointResolution: "auto",
            serverEntrypoint: "astro/app",
            supportedAstroFeatures: { serverOutput: "stable" },
          }),
      },
    },
  },
);

export default defineConfig({
  define,
  test: {
    testTimeout: 20_000,
    coverage: {
      provider: "v8",
      reportsDirectory: "./coverage",
      reporter: ["text", "html", "json-summary"],
      include: ["src/**/*.{ts,svelte,astro}", "workers/backup/**/*.ts"],
      exclude: [
        "**/*.d.ts",
        "**/*.config.{ts,js,mjs,cjs}",
        "src/integrations/**",
        "test/**",
        "workers/backup/node_modules/**",
      ],
      thresholds: {
        lines: 85,
        statements: 80,
        functions: 83,
        branches: 72,
      },
    },
    projects: [
      {
        test: {
          name: "server",
          include: ["test/*.test.ts"],
          environment: "node",
          globalSetup: ["./test/helpers/d1-global-setup.ts"],
        },
      },
      {
        plugins: [svelte()],
        resolve: {
          conditions: ["browser"],
          alias: { "astro:actions": fileURLToPath(new URL("./test/helpers/astro-actions.ts", import.meta.url)) },
        },
        test: { name: "ui", include: ["test/ui/**/*.test.ts"], environment: "happy-dom" },
      },
      astro,
    ],
  },
});
