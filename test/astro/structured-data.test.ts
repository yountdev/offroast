import svelteRenderer from "@astrojs/svelte/server.js";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { Window } from "happy-dom";
import { afterEach, describe, expect, test, vi } from "vitest";
import { helpSections } from "../../src/components/help/sections";
import { HELP_TOPICS } from "../../src/components/help/topics";
import { CHANGELOG } from "../../src/data/changelog";
import { setPageMode, type SignupMode } from "../../src/lib/auth/users";
import type { StructuredDataGraph } from "../../src/lib/structured-data";

vi.mock("cloudflare:workers", () => ({
  env: {
    DB: {
      prepare: () => ({
        bind: () => ({ first: async () => null, all: async () => ({ results: [] }) }),
        first: async () => null,
        all: async () => ({ results: [] }),
      }),
      batch: async (stmts: unknown[]) => stmts.map(() => ({ results: [] })),
    },
    VERIFY_LIMITER: { limit: async () => ({ success: true }) },
  },
}));

async function renderPage(
  modulePath: string,
  options: {
    url: string;
    params?: Record<string, string>;
    locals?: Record<string, unknown>;
    preview?: { pr: string; sha: string } | null;
    mode?: SignupMode;
  },
) {
  vi.stubGlobal("__DEMO_PREVIEW__", options.preview ?? null);
  const { default: Component } = await import(/* @vite-ignore */ modulePath);
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/svelte", renderer: svelteRenderer });
  const request = new Request(options.url);
  if (options.mode) setPageMode(request, options.mode);
  return container.renderToString(Component, {
    params: options.params,
    locals: { session: null, ...options.locals } as never,
    request,
  });
}

function parseHtml(html: string) {
  const window = new Window({ url: "https://offroast.example/" });
  return new window.DOMParser().parseFromString(html, "text/html");
}

function parseJsonLdScripts(html: string): StructuredDataGraph[] {
  const doc = parseHtml(html);
  const scripts = [...doc.querySelectorAll('script[type="application/ld+json"]')];
  return scripts.map((script) => JSON.parse(script.textContent ?? "") as StructuredDataGraph);
}

afterEach(() => vi.unstubAllGlobals());

describe("public route JSON-LD structured data", () => {
  test("landing page emits WebSite, WebApplication, and FAQPage matching visible FAQ copy in all signup modes", async () => {
    for (const mode of ["open", "invite", "closed"] as const) {
      const html = await renderPage("../../src/pages/index.astro", {
        url: "https://offroast.example/",
        mode,
      });

      const graphs = parseJsonLdScripts(html);
      expect(graphs, `mode=${mode}`).toHaveLength(1);
      expect(graphs[0]["@context"]).toBe("https://schema.org");
      expect(graphs[0]["@graph"].map((node) => node["@type"])).toEqual(["WebSite", "WebApplication", "FAQPage"]);

      const doc = parseHtml(html);
      const visibleItems = [...doc.querySelectorAll("#faq .answers details")].map((details) => ({
        question: details.querySelector("summary")?.textContent?.trim() ?? "",
        answer: details.querySelector("p")?.textContent?.trim() ?? "",
      }));
      expect(visibleItems).toHaveLength(5);

      const faqNode = graphs[0]["@graph"][2];
      const entities = faqNode.mainEntity as { name: string; acceptedAnswer: { text: string } }[];
      expect(entities).toHaveLength(5);
      for (const [index, visible] of visibleItems.entries()) {
        expect(entities[index].name).toBe(visible.question);
        expect(entities[index].acceptedAnswer.text).toBe(visible.answer);
      }
    }
  });

  test("help index emits BreadcrumbList and CollectionPage listing all 9 topics", async () => {
    const html = await renderPage("../../src/pages/help/index.astro", {
      url: "https://offroast.example/help",
    });

    const graphs = parseJsonLdScripts(html);
    expect(graphs).toHaveLength(1);
    expect(graphs[0]["@graph"].map((node) => node["@type"])).toEqual(["BreadcrumbList", "CollectionPage"]);

    const collection = graphs[0]["@graph"][1];
    expect(collection.url).toBe("https://offroast.example/help");
    const items = (collection.mainEntity as { itemListElement: { name: string; url: string }[] }).itemListElement;
    expect(items).toHaveLength(HELP_TOPICS.length);
    for (const [index, topic] of HELP_TOPICS.entries()) {
      expect(items[index].name).toBe(topic.title);
      expect(items[index].url).toBe(`https://offroast.example/help/${topic.slug}`);
    }
  });

  test("every help topic route emits BreadcrumbList and TechArticle with title, summary, canonical URL, and headings", async () => {
    const allSections = helpSections();

    for (const topic of HELP_TOPICS) {
      const html = await renderPage("../../src/pages/help/[topic].astro", {
        url: `https://offroast.example/help/${topic.slug}`,
        params: { topic: topic.slug },
      });

      const graphs = parseJsonLdScripts(html);
      expect(graphs, topic.slug).toHaveLength(1);
      expect(graphs[0]["@graph"].map((node) => node["@type"])).toEqual(["BreadcrumbList", "TechArticle"]);

      const [breadcrumb, article] = graphs[0]["@graph"];
      const crumbs = breadcrumb.itemListElement as { item: string; name: string }[];
      expect(crumbs.map((c) => c.item)).toEqual([
        "https://offroast.example/",
        "https://offroast.example/help",
        `https://offroast.example/help/${topic.slug}`,
      ]);

      expect(article.headline).toBe(topic.title);
      expect(article.description).toBe(topic.summary);
      expect(article.url).toBe(`https://offroast.example/help/${topic.slug}`);

      const expectedHeadings = allSections.filter((s) => s.slug === topic.slug && s.id).map((s) => s.title);
      if (expectedHeadings.length > 0) {
        expect(article.articleSection).toEqual(expectedHeadings);
      }
    }
  });

  test("changelog emits BreadcrumbList and CollectionPage with release entries", async () => {
    const html = await renderPage("../../src/pages/changelog.astro", {
      url: "https://offroast.example/changelog",
    });

    const graphs = parseJsonLdScripts(html);
    expect(graphs).toHaveLength(1);
    expect(graphs[0]["@graph"].map((node) => node["@type"])).toEqual(["BreadcrumbList", "CollectionPage"]);

    const collection = graphs[0]["@graph"][1];
    expect(collection.url).toBe("https://offroast.example/changelog");
    const items = (
      collection.mainEntity as { itemListElement: { item: { headline: string; datePublished: string } }[] }
    ).itemListElement;
    expect(items).toHaveLength(CHANGELOG.length);
    expect(items[0].item.headline).toBe(CHANGELOG[0].title);
    expect(items[0].item.datePublished).toBe(CHANGELOG[0].date);
  });

  test("demo emits BreadcrumbList and WebApplication with canonical URL", async () => {
    const html = await renderPage("../../src/pages/demo.astro", {
      url: "https://offroast.example/demo",
    });

    const graphs = parseJsonLdScripts(html);
    expect(graphs).toHaveLength(1);
    expect(graphs[0]["@graph"].map((node) => node["@type"])).toEqual(["BreadcrumbList", "WebApplication"]);
    expect(graphs[0]["@graph"][1].url).toBe("https://offroast.example/demo");
  });

  test("omits JSON-LD on preview builds, signed-in pages, auth pages, and 404 pages", async () => {
    const preview = { pr: "42", sha: "abc1234" };
    for (const [page, url, params] of [
      ["../../src/pages/index.astro", "https://offroast.example/", undefined],
      ["../../src/pages/help/index.astro", "https://offroast.example/help", undefined],
      ["../../src/pages/help/[topic].astro", "https://offroast.example/help/bags", { topic: "bags" }],
      ["../../src/pages/changelog.astro", "https://offroast.example/changelog", undefined],
      ["../../src/pages/demo.astro", "https://offroast.example/demo", undefined],
    ] as const) {
      const html = await renderPage(page, { url, params, preview });
      expect(parseJsonLdScripts(html), `preview ${url}`).toHaveLength(0);
    }

    const signedInSession = { userId: 1, email: "member@offroast.example", timeZone: "UTC" };
    for (const [page, url, params] of [
      ["../../src/pages/help/index.astro", "https://offroast.example/help", undefined],
      ["../../src/pages/help/[topic].astro", "https://offroast.example/help/bags", { topic: "bags" }],
      ["../../src/pages/changelog.astro", "https://offroast.example/changelog", undefined],
    ] as const) {
      const html = await renderPage(page, { url, params, locals: { session: signedInSession } });
      expect(parseJsonLdScripts(html), `signed-in ${url}`).toHaveLength(0);
    }

    for (const [page, url] of [
      ["../../src/pages/login.astro", "https://offroast.example/login"],
      ["../../src/pages/signup.astro", "https://offroast.example/signup"],
    ] as const) {
      const html = await renderPage(page, { url });
      expect(parseJsonLdScripts(html), `auth ${url}`).toHaveLength(0);
    }

    const notFoundHtml = await renderPage("../../src/pages/help/[topic].astro", {
      url: "https://offroast.example/help/does-not-exist",
      params: { topic: "does-not-exist" },
    });
    expect(parseJsonLdScripts(notFoundHtml)).toHaveLength(0);
  });
});
