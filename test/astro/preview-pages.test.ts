import svelteRenderer from "@astrojs/svelte/server.js";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { Window } from "happy-dom";
import { afterEach, expect, test, vi } from "vitest";
import { HELP_TOPICS } from "../../src/components/help/topics";
import type { PreviewState } from "../../src/lib/preview";
import { GET as getSitemap } from "../../src/pages/sitemap.xml";

// A database that says sign-ups are closed, so a page that uses the preview's answer looks different.
vi.mock("cloudflare:workers", () => ({
  env: {
    DB: { prepare: () => ({ bind: () => ({ first: async () => null }), first: async () => null }) },
    VERIFY_LIMITER: { limit: async () => ({ success: true }) },
  },
}));

vi.mock("../../src/lib/layout", () => ({
  loadAppLayout: async () => ({
    appSettings: { keyboard_shortcuts_enabled: false },
    readOnly: false,
    passkeyRename: "",
    showRewind: false,
    rewindYear: 2026,
  }),
}));

const preview: PreviewState = { signups: "open", paused: false, emailLink: "code", newAccount: false };

async function render(
  modulePath: string,
  built: boolean,
  locals: object = { preview },
  url = "https://offroast.example/",
  params?: Record<string, string>,
) {
  vi.stubGlobal("__DEMO_PREVIEW__", built ? { pr: "7", sha: "abc1234" } : null);
  const { default: Page } = await import(/* @vite-ignore */ modulePath);
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/svelte", renderer: svelteRenderer });
  return container.renderToString(Page, {
    locals: { session: null, ...locals } as never,
    request: new Request(url),
    ...(params ? { params } : {}),
  });
}

function parseDocument(html: string) {
  const window = new Window({
    url: "https://offroast.example/",
    settings: {
      disableCSSFileLoading: true,
      disableJavaScriptFileLoading: true,
      disableJavaScriptEvaluation: true,
      fetch: {
        interceptor: {
          beforeAsyncRequest: async ({ window }) => new window.Response(),
        },
      },
    },
  });
  return new window.DOMParser().parseFromString(html, "text/html");
}

function assertNoIndexWithoutSocial(html: string, label: string) {
  const doc = parseDocument(html);
  expect(doc.querySelector('meta[name="robots"]')?.getAttribute("content"), label).toBe("noindex, nofollow");
  expect(doc.querySelector('link[rel="canonical"]'), label).toBeNull();
  expect(doc.querySelector('meta[name="description"]'), label).toBeNull();
  expect(doc.querySelector('meta[property^="og:"]'), label).toBeNull();
  expect(doc.querySelector('meta[name^="twitter:"]'), label).toBeNull();
}

afterEach(() => vi.unstubAllGlobals());

test("sign-in pages ignore preview values in a normal build", async () => {
  expect(await render("../../src/pages/signup.astro", true)).not.toContain("Sign-ups are closed");
  expect(await render("../../src/pages/signup.astro", false)).toContain("Sign-ups are closed");
  expect(await render("../../src/pages/login/email.astro", true)).toContain("Go back to where you asked");
  const loginEmail = await render("../../src/pages/login/email.astro", false);
  expect(loginEmail).toContain("Checking your link…");
  expect(loginEmail).not.toContain("Open the link or use the code");
  expect(loginEmail).toContain("<title>Sign in / Off Roast</title>");
  expect(loginEmail).not.toContain("hills-page");

  expect(await render("../../src/pages/signup/email.astro", true)).toContain("Go back to where you asked");
  const signupEmail = await render("../../src/pages/signup/email.astro", false);
  expect(signupEmail).toContain("Checking your link…");
  expect(signupEmail).not.toContain("Open the link or use the code");
  expect(signupEmail).toContain("<title>Create an account / Off Roast</title>");
  expect(signupEmail).toContain("hills-page");

  const legacy = await render(
    "../../src/pages/login/email.astro",
    false,
    {},
    "https://offroast.example/login/email?t=expired-token",
  );
  expect(legacy).toContain("Link expired");

  expect(await render("../../src/pages/login.astro", true)).toContain("Create an account");
  expect(await render("../../src/pages/login.astro", false)).not.toContain("Create an account");
});

test("only previews ask search engines to stay away from public pages", async () => {
  const robots = /<meta name="robots"/;
  for (const page of ["../../src/pages/changelog.astro", "../../src/pages/index.astro"]) {
    expect(await render(page, false, {}), page).not.toMatch(robots);
    expect(await render(page, true, {}), page).toMatch(robots);
  }
});

test("all 13 sitemap routes emit complete canonical, Open Graph, and Twitter tags", async () => {
  const origin = "https://offroast.example";
  const sitemapResponse = await getSitemap({
    site: new URL(origin),
    url: new URL(`${origin}/sitemap.xml`),
  } as never);
  const sitemapXml = await sitemapResponse.text();
  const sitemapPaths = [...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);

  const routes: { path: string; page: string; title: string; description: string; params?: Record<string, string> }[] =
    [
      {
        path: "/",
        page: "../../src/pages/index.astro",
        title: "Off Roast: coffee bag and rest tracker",
        description:
          "Compare how long your coffees have rested, pause the count in the freezer, and see how many weeks of coffee you have on hand.",
      },
      {
        path: "/demo",
        page: "../../src/pages/demo.astro",
        title: "Demo / Off Roast",
        description:
          "Try Off Roast with sample coffees. Track rest days, freeze bags, and plan what to brew next. Edits stay in your browser.",
      },
      {
        path: "/changelog",
        page: "../../src/pages/changelog.astro",
        title: "Changelog / Off Roast",
        description: "What’s new in Off Roast, the coffee bag and rest tracker.",
      },
      {
        path: "/help",
        page: "../../src/pages/help/index.astro",
        title: "Help / Off Roast",
        description:
          "How Off Roast counts rest days, handles frozen coffee, picks the next bag and works out prices and stats.",
      },
      ...HELP_TOPICS.map((topic) => ({
        path: `/help/${topic.slug}`,
        page: "../../src/pages/help/[topic].astro",
        title: `${topic.title} help / Off Roast`,
        description: topic.summary,
        params: { topic: topic.slug },
      })),
    ];

  expect(sitemapPaths).toHaveLength(13);
  expect(sitemapPaths).toEqual(routes.map((r) => r.path));

  const previewImage = `${origin}/brand/preview.png?v=2`;
  const previewAlt = "Which bag should you open next? Nyeri from Kenya and Guji from Ethiopia sit behind green hills.";

  for (const route of routes) {
    const expectedCanonical = `${origin}${route.path}`;
    const html = await render(route.page, false, {}, expectedCanonical, route.params);
    const doc = parseDocument(html);

    expect(doc.querySelector('meta[name="robots"]'), route.path).toBeNull();
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute("href"), route.path).toBe(expectedCanonical);
    expect(doc.querySelector('meta[name="description"]')?.getAttribute("content"), route.path).toBe(route.description);
    expect(doc.querySelector('meta[property="og:type"]')?.getAttribute("content"), route.path).toBe("website");
    expect(doc.querySelector('meta[property="og:site_name"]')?.getAttribute("content"), route.path).toBe("Off Roast");
    expect(doc.querySelector('meta[property="og:url"]')?.getAttribute("content"), route.path).toBe(expectedCanonical);
    expect(doc.querySelector('meta[property="og:title"]')?.getAttribute("content"), route.path).toBe(route.title);
    expect(doc.querySelector('meta[property="og:description"]')?.getAttribute("content"), route.path).toBe(
      route.description,
    );
    expect(doc.querySelector('meta[property="og:image"]')?.getAttribute("content"), route.path).toBe(previewImage);
    expect(doc.querySelector('meta[property="og:image:width"]')?.getAttribute("content"), route.path).toBe("1200");
    expect(doc.querySelector('meta[property="og:image:height"]')?.getAttribute("content"), route.path).toBe("630");
    expect(doc.querySelector('meta[property="og:image:alt"]')?.getAttribute("content"), route.path).toBe(previewAlt);
    expect(doc.querySelector('meta[name="twitter:card"]')?.getAttribute("content"), route.path).toBe(
      "summary_large_image",
    );
    expect(doc.querySelector('meta[name="twitter:title"]')?.getAttribute("content"), route.path).toBe(route.title);
    expect(doc.querySelector('meta[name="twitter:description"]')?.getAttribute("content"), route.path).toBe(
      route.description,
    );
    expect(doc.querySelector('meta[name="twitter:image"]')?.getAttribute("content"), route.path).toBe(previewImage);
  }

  // Prerendered file builds request /demo.html, which must still canonicalize to /demo.
  const demoFileHtml = await render("../../src/pages/demo.astro", false, {}, `${origin}/demo.html`);
  const demoFileDoc = parseDocument(demoFileHtml);
  expect(demoFileDoc.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(`${origin}/demo`);
  expect(demoFileDoc.querySelector('meta[property="og:url"]')?.getAttribute("content")).toBe(`${origin}/demo`);
});

test("PR preview builds and non-indexable routes emit noindex and omit canonical and social tags", async () => {
  const origin = "https://offroast.example";

  for (const [page, path, params] of [
    ["../../src/pages/index.astro", "/", undefined],
    ["../../src/pages/demo.astro", "/demo", undefined],
    ["../../src/pages/changelog.astro", "/changelog", undefined],
    ["../../src/pages/help/index.astro", "/help", undefined],
    ["../../src/pages/help/[topic].astro", "/help/bags", { topic: "bags" }],
  ] as const) {
    assertNoIndexWithoutSocial(await render(page, true, {}, `${origin}${path}`, params), `preview ${path}`);
  }

  assertNoIndexWithoutSocial(await render("../../src/pages/login.astro", false, {}, `${origin}/login`), "auth /login");
  assertNoIndexWithoutSocial(
    await render("../../src/pages/privacy.astro", false, {}, `${origin}/privacy`),
    "legal /privacy",
  );
  assertNoIndexWithoutSocial(
    await render(
      "../../src/pages/help/index.astro",
      false,
      { session: { userId: "u1", timeZone: "UTC", createdAt: "2026-01-01" } },
      `${origin}/help`,
    ),
    "signed-in /help",
  );
});
