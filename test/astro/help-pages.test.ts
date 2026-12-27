import svelteRenderer from "@astrojs/svelte/server.js";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { Window } from "happy-dom";
import { describe, expect, test, vi } from "vitest";
import { slugify } from "../../src/components/help/sections";
import { HELP_GROUPS, HELP_POPULAR } from "../../src/components/help/topics";

vi.mock("cloudflare:workers", () => ({
  env: { DB: { prepare: () => ({ bind: () => ({ first: async () => null }), first: async () => null }) } },
}));
vi.mock("../../src/lib/limits", () => ({ isReadOnly: async () => false }));
vi.mock("../../src/lib/auth/passkeys", () => ({ passkeyRenameCode: async () => null }));
vi.mock("../../src/lib/db/stats", () => ({ getSettings: async () => ({}), rewindAvailable: async () => false }));

async function renderAstro(modulePath: string, options: Parameters<AstroContainer["renderToString"]>[1] = {}) {
  const { default: Component } = await import(/* @vite-ignore */ modulePath);
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/svelte", renderer: svelteRenderer });
  return container.renderToString(Component, options);
}

describe("static Astro help pages", () => {
  test("help index renders unique group section ids, popular questions, and only hydrates SearchBox", async () => {
    const html = await renderAstro("../../src/pages/help/index.astro", {
      locals: { session: null } as never,
      request: new Request("https://offroast.example/help"),
    });

    const window = new Window();
    window.document.body.innerHTML = html;
    const doc = window.document;

    const groupSections = [...doc.querySelectorAll("section[aria-labelledby]")].filter(
      (section) => section.getAttribute("aria-labelledby") !== "help-popular",
    );
    expect(groupSections).toHaveLength(HELP_GROUPS.length);

    const seenIds = new Set<string>();
    for (const [index, group] of HELP_GROUPS.entries()) {
      const section = groupSections[index];
      const labelledBy = section.getAttribute("aria-labelledby");
      const heading = section.querySelector("h2");
      const expectedId = `help-group-${slugify(group.label)}`;

      expect(labelledBy).toBe(expectedId);
      expect(labelledBy).toBeTruthy();
      expect(labelledBy).not.toMatch(/\s/);
      expect(heading?.id).toBe(labelledBy);
      expect(heading?.textContent?.trim()).toBe(group.label);
      expect(seenIds.has(labelledBy!)).toBe(false);
      seenIds.add(labelledBy!);
    }

    const popularLinks = [...doc.querySelectorAll('section[aria-labelledby="help-popular"] a')];
    expect(popularLinks).toHaveLength(HELP_POPULAR.length);

    const islands = [...doc.querySelectorAll("astro-island")];
    expect(islands).toHaveLength(1);
    expect(islands[0].getAttribute("component-url")).toContain("SearchBox.svelte");
  });

  test("help topic renders server-side Markdown, HelpNav, TOC, and prev/next without Svelte hydration islands", async () => {
    const html = await renderAstro("../../src/pages/help/[topic].astro", {
      params: { topic: "rest-windows" },
      locals: { session: null } as never,
      request: new Request("https://offroast.example/help/rest-windows"),
    });

    const window = new Window();
    window.document.body.innerHTML = html;
    const doc = window.document;

    expect(doc.querySelector("h1")?.textContent?.trim()).toBe("Rest windows");
    expect(doc.querySelector('nav[aria-label="Help topics"] a[aria-current="page"]')?.getAttribute("href")).toBe(
      "/help/rest-windows",
    );
    expect(doc.querySelectorAll('nav[aria-label="On this page"]')).toHaveLength(2);
    expect(
      doc.querySelector('[data-help-doc] h2[id="how-is-a-rest-window-worked-out"]')?.getAttribute("tabindex"),
    ).toBe("-1");
    expect(doc.querySelector('nav[aria-label="More help"] a[href="/help/bags"]')).not.toBeNull();
    expect(doc.querySelector('nav[aria-label="More help"] a[href="/help/freezing"]')).not.toBeNull();
    expect(doc.querySelectorAll("astro-island")).toHaveLength(0);
  });
});
