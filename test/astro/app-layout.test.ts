import svelteRenderer from "@astrojs/svelte/server.js";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { expect, test, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("../../src/lib/limits", () => ({ isReadOnly: async () => false }));
const passkeyRenameCode = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/auth/passkeys", () => ({ passkeyRenameCode }));
const getSettings = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("../../src/lib/db/stats", () => ({ getSettings, rewindAvailable: async () => false }));

async function mainTag(createdAt: string) {
  // A plain path, since tsc can't resolve .astro files.
  const path = "../../src/layouts/App.astro";
  const { default: App } = await import(/* @vite-ignore */ path);
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/svelte", renderer: svelteRenderer });
  const html = await container.renderToString(App, { locals: { session: { userId: 1, timeZone: "UTC", createdAt } } as never });
  return /<main id="main-content"[^>]*>/.exec(html)![0];
}

test("every signed-in page says when its session signed in, and if a passkey needs renaming", async () => {
  for (const [createdAt, code] of [["2026-12-23T10:00:00.000Z", "abc"], ["2026-12-23T11:00:00.000Z", null]] as const) {
    passkeyRenameCode.mockResolvedValue(code);
    const main = await mainTag(createdAt);
    expect(main).toContain(`data-signed-in="${createdAt}"`);
    expect(/data-passkey-rename="(.*?)"/.exec(main)?.[1] ?? null).toBe(code);
  }
});

test("every signed-in page exposes keyboard_shortcuts_enabled on main", async () => {
  passkeyRenameCode.mockResolvedValue(null);
  getSettings.mockResolvedValueOnce({ keyboard_shortcuts_enabled: false });
  expect(await mainTag("2026-12-23T10:00:00.000Z")).toContain('data-keyboard-shortcuts="0"');
  getSettings.mockResolvedValueOnce({ keyboard_shortcuts_enabled: true });
  expect(await mainTag("2026-12-23T10:00:00.000Z")).toContain('data-keyboard-shortcuts="1"');
});

test("a page still loads when checking for old passkeys fails", async () => {
  passkeyRenameCode.mockRejectedValue(new Error("D1_ERROR"));
  const main = await mainTag("2026-12-23T10:00:00.000Z");
  expect(main).toContain("data-signed-in");
  expect(main).not.toContain("data-passkey-rename");
});
