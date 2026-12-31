import svelteRenderer from "@astrojs/svelte/server.js";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { Window } from "happy-dom";
import { describe, expect, test, vi } from "vitest";
import { slugify } from "../../src/components/help/sections";
import { HELP_GROUPS, HELP_POPULAR } from "../../src/components/help/topics";

vi.mock("cloudflare:workers", () => ({
  env: { DB: { prepare: () => ({ bind: () => ({ first: async () => null }), first: async () => null }) } },
}));
vi.mock("../../src/lib/db/stats", () => ({ getSettings: async () => ({}), rewindAvailable: async () => false }));
vi.mock("../../src/lib/layout", () => ({
  loadAppLayout: async () => ({
    appSettings: { keyboard_shortcuts_enabled: true },
    readOnly: false,
    passkeyRename: null,
    showRewind: false,
    rewindYear: 2026,
  }),
}));

async function renderAstroResponse(
  modulePath: string,
  options: Parameters<AstroContainer["renderToResponse"]>[1] = {},
) {
  const { default: Component } = await import(/* @vite-ignore */ modulePath);
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/svelte", renderer: svelteRenderer });
  return container.renderToResponse(Component, options);
}

async function renderAstro(modulePath: string, options: Parameters<AstroContainer["renderToString"]>[1] = {}) {
  const { default: Component } = await import(/* @vite-ignore */ modulePath);
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/svelte", renderer: svelteRenderer });
  return container.renderToString(Component, options);
}

describe("static Astro help pages", () => {
  test("help index renders unique group section ids, popular questions, and static search shell without islands", async () => {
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

    expect(doc.querySelectorAll("astro-island")).toHaveLength(0);

    const search = doc.querySelector('[role="search"][data-help-search]');
    expect(search).not.toBeNull();
    expect(search!.querySelector('label[for="help-search"]')?.textContent?.trim()).toBe("Search help");

    const input = search!.querySelector("#help-search[data-search-input]");
    expect(input).not.toBeNull();
    expect(input!.getAttribute("type")).toBe("search");
    expect(input!.getAttribute("autocomplete")).toBe("off");

    const status = search!.querySelector('[role="status"][data-search-status]');
    expect(status).not.toBeNull();
    expect(status!.getAttribute("aria-live")).toBe("polite");
    expect(status!.getAttribute("aria-atomic")).toBe("true");
    expect(status!.classList.contains("sr-only")).toBe(true);
    expect(status!.textContent).toBe("");
  });

  test("help topic renders server-side Markdown, HelpNav switcher, SearchBox, TOC, and prev/next without Svelte hydration islands", async () => {
    const html = await renderAstro("../../src/pages/help/[topic].astro", {
      params: { topic: "rest-windows" },
      locals: { session: null } as never,
      request: new Request("https://offroast.example/help/rest-windows"),
    });

    const window = new Window();
    window.document.body.innerHTML = html;
    const doc = window.document;

    expect(doc.querySelector("h1")?.textContent?.trim()).toBe("Rest windows");

    const toggle = doc.querySelector('nav[aria-label="Help topics"] button[data-side-toggle]');
    expect(toggle).not.toBeNull();
    expect(toggle!.getAttribute("data-sheet-trigger")).toBe("help-menu");
    expect(toggle!.getAttribute("aria-haspopup")).toBe("dialog");
    expect(toggle!.getAttribute("aria-controls")).toBe("help-menu");
    expect(toggle!.textContent?.replace(/\s+/g, " ").trim()).toContain("Bags and rest / Rest windows");

    const menu = doc.querySelector("dialog#help-menu[data-mobile-sheet][data-side-nav]");
    expect(menu).not.toBeNull();
    expect(menu!.getAttribute("role")).toBe("generic");
    expect(menu!.getAttribute("data-sheet-labelledby")).toBe("help-menu-title");
    expect(menu!.getAttribute("aria-labelledby")).toBeNull();
    expect(menu!.querySelector("button[data-sheet-close]")?.getAttribute("aria-label")).toBe("Close help topics");
    expect(menu!.querySelector('a[href="/help"]')?.textContent?.trim()).toBe("All help topics");
    expect(menu!.querySelector('a[aria-current="page"]')?.getAttribute("href")).toBe("/help/rest-windows");

    const search = doc.querySelector('[role="search"][data-help-search]');
    expect(search).not.toBeNull();
    expect(search!.getAttribute("data-search-align")).toBe("left");
    expect(search!.querySelector("#help-search[data-search-input]")).not.toBeNull();
    expect(search!.querySelector('[role="status"][data-search-status]')).not.toBeNull();

    expect(doc.querySelectorAll('nav[aria-label="On this page"]')).toHaveLength(2);
    expect(
      doc.querySelector('[data-help-doc] h2[id="how-is-a-rest-window-worked-out"]')?.getAttribute("tabindex"),
    ).toBe("-1");
    expect(doc.querySelector('nav[aria-label="More help"] a[href="/help/bags"]')).not.toBeNull();
    expect(doc.querySelector('nav[aria-label="More help"] a[href="/help/freezing"]')).not.toBeNull();
    expect(doc.querySelectorAll("astro-island")).toHaveLength(0);
  });

  test("unknown help topic returns the shared HTML 404 page with recovery links", async () => {
    const response = await renderAstroResponse("../../src/pages/help/[topic].astro", {
      params: { topic: "does-not-exist" },
      locals: { session: null } as never,
      request: new Request("https://offroast.example/help/does-not-exist"),
    });

    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");

    const window = new Window();
    window.document.write(await response.text());
    const doc = window.document;

    expect(doc.querySelector("h1")?.textContent?.trim()).toBe("Page not found");
    expect(doc.querySelector("header[data-site-header]")).not.toBeNull();
    expect(doc.querySelector('footer nav[aria-label="Footer"]')).not.toBeNull();
    expect(doc.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex, nofollow");
    expect(doc.querySelector('nav[aria-label="Page not found"] a[href="/"]')).not.toBeNull();
    expect(doc.querySelector('nav[aria-label="Page not found"] a[href="/help"]')).not.toBeNull();
    expect(doc.querySelector('nav[aria-label="Page not found"] a[href="/demo"]')).not.toBeNull();
  });
  test("every help topic page renders SearchBox and the mobile topic switcher", async () => {
    for (const group of HELP_GROUPS) {
      for (const topic of group.topics) {
        const html = await renderAstro("../../src/pages/help/[topic].astro", {
          params: { topic: topic.slug },
          locals: { session: null } as never,
          request: new Request(`https://offroast.example/help/${topic.slug}`),
        });

        const window = new Window();
        window.document.body.innerHTML = html;
        const doc = window.document;

        expect(doc.querySelector('[role="search"][data-help-search] #help-search[data-search-input]')).not.toBeNull();
        const toggle = doc.querySelector('button[data-sheet-trigger="help-menu"][data-side-toggle]');
        expect(toggle?.textContent?.replace(/\s+/g, " ").trim()).toContain(`${group.label} / ${topic.title}`);
      }
    }
  });

  test("signed-in internal help, changelog, and legal routes render inside the App shell", async () => {
    const session = { userId: 1, timeZone: "UTC", createdAt: "2026-12-23T10:00:00.000Z" };
    const cases: Array<[string, string, Record<string, string> | undefined, string]> = [
      ["../../src/pages/in/help/index.astro", "https://offroast.example/help", undefined, "Help"],
      ["../../src/pages/in/help/[topic].astro", "https://offroast.example/help/bags", { topic: "bags" }, "Bags"],
      ["../../src/pages/in/changelog.astro", "https://offroast.example/changelog", undefined, "Changelog"],
      ["../../src/pages/in/privacy.astro", "https://offroast.example/privacy", undefined, "Privacy"],
      ["../../src/pages/in/terms.astro", "https://offroast.example/terms", undefined, "Terms"],
    ];

    for (const [modulePath, url, params, heading] of cases) {
      const html = await renderAstro(modulePath, {
        params,
        locals: { session } as never,
        request: new Request(url),
      });
      expect(html, modulePath).toContain("data-toast-host");
      expect(html, modulePath).toContain(heading);
    }
  });
});
