import svelteRenderer from "@astrojs/svelte/server.js";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { expect, test, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("../../src/lib/limits", () => ({ isReadOnly: async () => false }));
vi.mock("../../src/lib/db/stats", () => ({ getSettings: async () => ({}), rewindAvailable: async () => false }));

test("every signed-in page says when its session signed in", async () => {
  // A plain path, since tsc can't resolve .astro files.
  const path = "../../src/layouts/App.astro";
  const { default: App } = await import(/* @vite-ignore */ path);
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/svelte", renderer: svelteRenderer });
  for (const createdAt of ["2026-12-23T10:00:00.000Z", "2026-12-23T11:00:00.000Z"]) {
    const html = await container.renderToString(App, { locals: { session: { userId: 1, timeZone: "UTC", createdAt } } as never });
    expect(/<main id="main-content"[^>]*>/.exec(html)?.[0]).toContain(`data-signed-in="${createdAt}"`);
  }
});
