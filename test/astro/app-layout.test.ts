import svelteRenderer from "@astrojs/svelte/server.js";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { expect, test, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("../../src/lib/limits", () => ({ isReadOnly: async () => false }));
const passkeyRenameCode = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/auth/passkeys", () => ({ passkeyRenameCode }));
vi.mock("../../src/lib/db/stats", () => ({ getSettings: async () => ({}), rewindAvailable: async () => false }));

test("every signed-in page says when its session signed in, and if a passkey needs renaming", async () => {
  // A plain path, since tsc can't resolve .astro files.
  const path = "../../src/layouts/App.astro";
  const { default: App } = await import(/* @vite-ignore */ path);
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/svelte", renderer: svelteRenderer });
  for (const [createdAt, code] of [["2026-12-23T10:00:00.000Z", "abc"], ["2026-12-23T11:00:00.000Z", null]]) {
    passkeyRenameCode.mockResolvedValue(code);
    const html = await container.renderToString(App, { locals: { session: { userId: 1, timeZone: "UTC", createdAt } } as never });
    const main = /<main id="main-content"[^>]*>/.exec(html)![0];
    expect(main).toContain(`data-signed-in="${createdAt}"`);
    expect(/data-passkey-rename="(.*?)"/.exec(main)?.[1] ?? null).toBe(code);
  }
});
