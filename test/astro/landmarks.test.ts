import svelteRenderer from "@astrojs/svelte/server.js";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { afterEach, expect, test, vi } from "vitest";
import { hidesTabBar, MAIN_CLASS, mainClass } from "../../src/components/nav/links";
import { setPageMode } from "../../src/lib/auth/users";
import { TOUCH_ICON } from "../../src/shared/brand";

vi.mock("cloudflare:workers", () => ({
  env: {
    DB: {
      prepare: () => ({ bind: () => ({ first: async () => null }), first: async () => null }),
      batch: async (stmts: unknown[]) => stmts.map(() => ({ results: [] })),
    },
  },
}));

async function renderAstro(modulePath: string, options: Parameters<AstroContainer["renderToString"]>[1] = {}) {
  const { default: Component } = await import(/* @vite-ignore */ modulePath);
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/svelte", renderer: svelteRenderer });
  return container.renderToString(Component, options);
}

afterEach(() => vi.unstubAllGlobals());

test("App layout renders a shared skip link and places VersionFooter outside main", async () => {
  const html = await renderAstro("../../src/layouts/App.astro", {
    locals: { session: { userId: 1, timeZone: "UTC", createdAt: "2026-12-23T10:00:00.000Z" } } as never,
    request: new Request("https://offroast.example/"),
  });

  expect(html).toMatch(/<a[^>]+href="#main-content"[^>]*>\s*Skip to content\s*<\/a>/);
  const mainMatch = /<main id="main-content"[^>]*>([\s\S]*?)<\/main>/.exec(html);
  expect(mainMatch).not.toBeNull();
  expect(mainMatch![0]).toContain('tabindex="-1"');
  expect(mainMatch![1]).not.toContain("<footer");
  expect(html.slice(mainMatch!.index + mainMatch![0].length)).toContain("<footer");
});

test("App layout mounts no client islands and renders static toast host, live announcers, and build time", async () => {
  const html = await renderAstro("../../src/layouts/App.astro", {
    locals: { session: { userId: 1, timeZone: "UTC", createdAt: "2026-12-23T10:00:00.000Z" } } as never,
    request: new Request("https://offroast.example/"),
  });

  expect(html).not.toContain("<astro-island");
  expect(html).toContain("data-toast-host");
  expect(html).toContain("data-toast-list");
  expect(html).toContain("data-build-time");

  const hostMatch = /<section[^>]+data-toast-host[^>]*>([\s\S]*?)<\/section>/.exec(html);
  expect(hostMatch).not.toBeNull();
  const hostInner = hostMatch![1];
  expect(hostInner).toMatch(
    /<div[^>]+data-toast-live="polite"[^>]+role="status"[^>]+aria-live="polite"[^>]+aria-atomic="true"[^>]+class="[^"]*\bsr-only\b[^"]*"/,
  );
  expect(hostInner).toMatch(
    /<div[^>]+data-toast-live="assertive"[^>]+role="alert"[^>]+aria-live="assertive"[^>]+aria-atomic="true"[^>]+class="[^"]*\bsr-only\b[^"]*"/,
  );
  expect(hostInner).toMatch(/<ol[^>]+data-toast-list[^>]*><\/ol>/);
});

test("demo page renders top-level DemoBanner aside without a header wrapper and uses demo-skip", async () => {
  vi.stubGlobal("__DEMO_PREVIEW__", null);
  const html = await renderAstro("../../src/pages/demo.astro", {
    locals: { session: null } as never,
    request: new Request("https://offroast.example/demo"),
  });

  expect(html).toMatch(/<a[^>]+id="demo-skip"[^>]+href="#main-content"[^>]*>\s*Skip to content\s*<\/a>/);
  expect(html).not.toMatch(/<header[^>]*>\s*<aside/);
  expect(html).toMatch(/<aside[^>]+aria-label="Demo mode"[^>]+class="[^"]*font-ui[^"]*"/);

  const mainMatch = /<main id="main-content"[^>]*>([\s\S]*?)<\/main>/.exec(html);
  expect(mainMatch).not.toBeNull();
  const mainHtml = mainMatch![1];
  expect(mainHtml).toMatch(/<h1[^>]*>Off Roast demo<\/h1>/);
  expect(mainHtml).toContain("Try Off Roast with sample coffees.");
  expect(mainHtml).toMatch(/<p[^>]+role="status"[^>]*>Opening the demo…<\/p>/);
  const noscriptMatch = /<noscript>([\s\S]*?)<\/noscript>/.exec(mainHtml);
  expect(noscriptMatch).not.toBeNull();
  expect(noscriptMatch![1]).toContain("Enable JavaScript");
  expect(noscriptMatch![1]).toContain('href="/"');
  expect(noscriptMatch![1]).toContain('href="/help"');
});

test("guidelines page renders skip link before header and focusable main", async () => {
  const html = await renderAstro("../../src/pages/guidelines.astro", {
    locals: { session: null } as never,
    request: new Request("https://offroast.example/guidelines"),
  });

  const skipIdx = html.indexOf('href="#main-content"');
  const headerIdx = html.indexOf("<header");
  expect(skipIdx).toBeGreaterThan(-1);
  expect(headerIdx).toBeGreaterThan(skipIdx);
  expect(html).toMatch(/<main id="main-content"[^>]*tabindex="-1"/);
});

test("AuthShell renders focusable main with and without hills", async () => {
  for (const hills of [false, true]) {
    const html = await renderAstro("../../src/layouts/AuthShell.astro", {
      props: { title: "Sign in", hills },
      locals: { session: null } as never,
      request: new Request("https://offroast.example/login"),
    });
    expect(html).toMatch(/<a[^>]+href="#main-content"[^>]*>\s*Skip to content\s*<\/a>/);
    expect(html).toMatch(/<main id="main-content"[^>]*tabindex="-1"/);
  }
});

test("Landing renders skip link and focusable main", async () => {
  const html = await renderAstro("../../src/components/landing/Landing.astro", {
    locals: { session: null } as never,
    request: new Request("https://offroast.example/"),
  });
  expect(html).toMatch(/<a[^>]+href="#main-content"[^>]*>\s*Skip to content\s*<\/a>/);
  expect(html).toMatch(/<main id="main-content"[^>]*tabindex="-1"/);
});

test("PublicHeader renders Demo as a quiet button beside Create account when sign-ups are open", async () => {
  const homeReq = new Request("https://offroast.example/");
  setPageMode(homeReq, "open");
  const homeHtml = await renderAstro("../../src/components/nav/PublicHeader.astro", {
    locals: { session: null } as never,
    request: homeReq,
  });
  expect(homeHtml).toMatch(/<a[^>]+href="\/demo"[^>]+class="[^"]*action quiet[^"]*"[^>]*>Demo<\/a>/);
  expect(homeHtml).toMatch(/<a[^>]+href="\/signup"[^>]+class="[^"]*action[^"]*"[^>]*>Create account<\/a>/);
  expect(homeHtml).toContain("data-site-menu");
  expect(homeHtml).not.toContain('href="/help"');
  expect(homeHtml).not.toContain('href="/changelog"');

  const signupReq = new Request("https://offroast.example/signup");
  setPageMode(signupReq, "open");
  const signupHtml = await renderAstro("../../src/components/nav/PublicHeader.astro", {
    locals: { session: null } as never,
    request: signupReq,
  });
  expect(signupHtml).not.toContain("action quiet");
  expect(signupHtml).toMatch(/<a[^>]+href="\/demo"[^>]+class="[^"]*action[^"]*"[^>]*>Try the demo<\/a>/);
});

test("PublicHeader omits Help and Changelog links and hides the mobile menu when sign-ups are closed", async () => {
  const html = await renderAstro("../../src/components/nav/PublicHeader.astro", {
    locals: { session: null } as never,
    request: new Request("https://offroast.example/"),
  });
  expect(html).not.toContain('href="/help"');
  expect(html).not.toContain('href="/changelog"');
  expect(html).not.toContain("data-site-menu");
  expect(html).not.toContain('aria-label="Main"');
  expect(html).toContain('href="/login"');
  expect(html).toContain('href="/demo"');
});

test("404 page renders PublicShell chrome with HTTP 404, recovery links, and zero DB queries", async () => {
  const { env } = await import("cloudflare:workers");
  const prepareSpy = vi.spyOn(env.DB, "prepare");
  vi.stubGlobal("__DEMO_PREVIEW__", null);
  const modulePath = "../../src/pages/404.astro";
  const { default: Page } = await import(/* @vite-ignore */ modulePath);
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/svelte", renderer: svelteRenderer });

  const response = await container.renderToResponse(Page, {
    locals: { session: null } as never,
    request: new Request("https://offroast.example/does-not-exist"),
  });

  expect(response.status).toBe(404);
  expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
  expect(prepareSpy).not.toHaveBeenCalled();

  const html = await response.text();
  expect(html).toContain("<title>Page not found / Off Roast</title>");
  expect(html).toMatch(/<meta name="robots" content="noindex, nofollow"/);
  expect(html).toMatch(/<a[^>]+href="#main-content"[^>]*>\s*Skip to content\s*<\/a>/);
  expect(html).toContain("data-site-header");
  expect(html).toMatch(/<main id="main-content"[^>]*tabindex="-1"/);
  expect(html).toContain("<footer");
  expect(html).toContain('aria-label="Page not found"');
  expect(html).toContain('href="/"');
  expect(html).toContain('href="/help"');
  expect(html).toContain('href="/demo"');
  expect(html).not.toContain('aria-label="Development preview"');

  vi.stubGlobal("__DEMO_PREVIEW__", { pr: "294", sha: "abc1234" });
  const previewHtml = await container.renderToString(Page, {
    locals: { session: null } as never,
    request: new Request("https://pr-294.beta.example/does-not-exist"),
  });
  expect(previewHtml).toContain('aria-label="Development preview"');
  expect(previewHtml).toContain("PR #294");
  prepareSpy.mockRestore();
});
test("account-deleted page renders inside AuthShell with no toast host", async () => {
  const html = await renderAstro("../../src/pages/account-deleted.astro", {
    locals: { session: null } as never,
    request: new Request("https://offroast.example/account-deleted"),
  });
  expect(html).toMatch(/<a[^>]+href="#main-content"[^>]*>\s*Skip to content\s*<\/a>/);
  expect(html).toMatch(/<main id="main-content"[^>]*tabindex="-1"/);
  expect(html).toContain("Account deletion");
  expect(html).toContain("Back to Off Roast");
  expect(html).toContain("Sign in to keep your account");
  expect(html).not.toContain("data-toast-host");
});

test("all layouts and pages using Base emit manifest, iOS standalone meta, and versioned 180x180 touch icon", async () => {
  vi.stubGlobal("__DEMO_PREVIEW__", null);
  const routes: Array<[string, string, Parameters<AstroContainer["renderToString"]>[1]]> = [
    [
      "App",
      "../../src/layouts/App.astro",
      {
        locals: { session: { userId: 1, timeZone: "UTC", createdAt: "2026-12-23T10:00:00.000Z" } } as never,
        request: new Request("https://offroast.example/"),
      },
    ],
    [
      "PublicShell",
      "../../src/layouts/PublicShell.astro",
      {
        props: { title: "Help" },
        locals: { session: null } as never,
        request: new Request("https://offroast.example/help"),
      },
    ],
    [
      "AuthShell",
      "../../src/layouts/AuthShell.astro",
      {
        props: { title: "Sign in" },
        locals: { session: null } as never,
        request: new Request("https://offroast.example/login"),
      },
    ],
    [
      "demo",
      "../../src/pages/demo.astro",
      {
        locals: { session: null } as never,
        request: new Request("https://offroast.example/demo"),
      },
    ],
    [
      "Landing",
      "../../src/components/landing/Landing.astro",
      {
        locals: { session: null } as never,
        request: new Request("https://offroast.example/"),
      },
    ],
  ];

  for (const [label, modulePath, options] of routes) {
    const html = await renderAstro(modulePath, options);
    expect(html, `${label} should link manifest.webmanifest`).toMatch(
      /<link[^>]+rel="manifest"[^>]+href="\/manifest\.webmanifest"/,
    );
    expect(html, `${label} should emit apple-mobile-web-app-capable`).toMatch(
      /<meta[^>]+name="apple-mobile-web-app-capable"[^>]+content="yes"/,
    );
    expect(html, `${label} should emit mobile-web-app-capable`).toMatch(
      /<meta[^>]+name="mobile-web-app-capable"[^>]+content="yes"/,
    );
    expect(html, `${label} should emit versioned 180x180 apple-touch-icon`).toContain(
      `<link rel="apple-touch-icon" href="${TOUCH_ICON}" sizes="180x180">`,
    );
  }
});

test("AppHeader, TabBar, MAIN_CLASS, and mainClass(/add) include horizontal safe-area insets", async () => {
  const html = await renderAstro("../../src/layouts/App.astro", {
    locals: { session: { userId: 1, timeZone: "UTC", createdAt: "2026-12-23T10:00:00.000Z" } } as never,
    request: new Request("https://offroast.example/"),
  });

  const headerMatch = /<header[^>]+data-site-header[^>]*>[\s\S]*?<div[^>]+class="([^"]+)"/.exec(html);
  expect(headerMatch).not.toBeNull();
  expect(headerMatch![1]).toContain("pl-[max(1rem,env(safe-area-inset-left,0px))]");
  expect(headerMatch![1]).toContain("pr-[max(1rem,env(safe-area-inset-right,0px))]");
  expect(headerMatch![1]).toContain("lg:pl-[max(1.25rem,env(safe-area-inset-left,0px))]");
  expect(headerMatch![1]).toContain("lg:pr-[max(1.25rem,env(safe-area-inset-right,0px))]");

  const tabBarMatch = /<nav[^>]+data-tabbar[^>]+class="([^"]+)"/.exec(html);
  expect(tabBarMatch).not.toBeNull();
  expect(tabBarMatch![1]).toContain("pl-[env(safe-area-inset-left,0px)]");
  expect(tabBarMatch![1]).toContain("pr-[env(safe-area-inset-right,0px)]");

  for (const cls of [MAIN_CLASS, mainClass("/"), mainClass("/add"), mainClass("/bags/7/edit"), mainClass("/bags/7")]) {
    expect(cls).toContain("pl-[max(1.25rem,env(safe-area-inset-left,0px))]");
    expect(cls).toContain("pr-[max(1.25rem,env(safe-area-inset-right,0px))]");
  }
  expect(hidesTabBar("/add")).toBe(true);
  expect(hidesTabBar("/bags/7/edit")).toBe(true);
  expect(hidesTabBar("/bags/7/edit/")).toBe(true);
  expect(hidesTabBar("/bags/7")).toBe(false);
  expect(hidesTabBar("/")).toBe(false);
  expect(mainClass("/add")).toContain("pb-0");
  expect(mainClass("/bags/7/edit")).toContain("pb-0");
  expect(mainClass("/bags/7/edit/")).toContain("pb-0");
  expect(mainClass("/bags/7")).toBe(MAIN_CLASS);
});
