import { describe, expect, test } from "vitest";
import { HELP_TOPICS } from "../src/components/help/topics";
import { landingFaqItems } from "../src/components/landing/faq";
import { CHANGELOG } from "../src/data/changelog";
import {
  buildBreadcrumbList,
  buildChangelogStructuredData,
  buildDemoStructuredData,
  buildHelpIndexStructuredData,
  buildHelpTopicStructuredData,
  buildLandingStructuredData,
  resolveCanonicalUrl,
  serializeStructuredData,
  type StructuredDataGraph,
} from "../src/lib/structured-data";

const SITE = new URL("https://offroast.example");

describe("resolveCanonicalUrl", () => {
  test("resolves root and nested paths against URL or string site", () => {
    expect(resolveCanonicalUrl("/", SITE)).toBe("https://offroast.example/");
    expect(resolveCanonicalUrl("/help", SITE)).toBe("https://offroast.example/help");
    expect(resolveCanonicalUrl("/help/rest-windows", "https://offroast.example/some/path")).toBe(
      "https://offroast.example/help/rest-windows",
    );
    expect(resolveCanonicalUrl("/demo", "https://offroast.example/")).toBe("https://offroast.example/demo");
  });
});

describe("serializeStructuredData", () => {
  test("escapes closing script tags, HTML comments, and Unicode line separators while preserving JSON round-trip", () => {
    const graph: StructuredDataGraph = {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "WebSite",
          name: "Off Roast </script><script>alert(1)</script> <!-- comment -->",
          description: "Line\u2028break\u2029here",
        },
      ],
    };

    const serialized = serializeStructuredData(graph);

    expect(serialized).not.toContain("<");
    expect(serialized).not.toContain("</script>");
    expect(serialized).not.toContain("<!--");
    expect(serialized).not.toContain("\u2028");
    expect(serialized).not.toContain("\u2029");
    expect(serialized).toContain("\\u003c/script>");
    expect(serialized).toContain("\\u2028");
    expect(serialized).toContain("\\u2029");
    expect(JSON.parse(serialized)).toEqual(graph);
  });
});

describe("landingFaqItems", () => {
  test("returns 5 items with mode-specific first answer and matching segment text", () => {
    for (const mode of ["open", "invite", "closed"] as const) {
      const items = landingFaqItems(mode);
      expect(items).toHaveLength(5);
      for (const item of items) {
        const joined = item.segments.map((part) => (typeof part === "string" ? part : part.text)).join("");
        expect(item.answerText).toBe(joined);
      }
    }

    expect(landingFaqItems("open")[0].answerText).toContain("Yes. Create an account to keep your bags for good.");
    expect(landingFaqItems("invite")[0].answerText).toContain("create an account with an invite.");
    expect(landingFaqItems("closed")[0].answerText).toContain("Sign-ups are closed for now.");
  });
});

describe("schema graph builders", () => {
  test("buildBreadcrumbList creates 1-indexed ListItems with canonical URLs", () => {
    const breadcrumb = buildBreadcrumbList(
      [
        { name: "Off Roast", path: "/" },
        { name: "Help", path: "/help" },
      ],
      SITE,
    );

    expect(breadcrumb).toEqual({
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Off Roast", item: "https://offroast.example/" },
        { "@type": "ListItem", position: 2, name: "Help", item: "https://offroast.example/help" },
      ],
    });
  });

  test("buildLandingStructuredData builds WebSite, WebApplication, and FAQPage nodes", () => {
    const faq = landingFaqItems("open");
    const graph = buildLandingStructuredData(SITE, faq);

    expect(graph["@context"]).toBe("https://schema.org");
    expect(graph["@graph"].map((node) => node["@type"])).toEqual(["WebSite", "WebApplication", "FAQPage"]);

    const [website, app, faqPage] = graph["@graph"];
    expect(website.url).toBe("https://offroast.example/");
    expect(app.url).toBe("https://offroast.example/");
    expect(app.image).toBe("https://offroast.example/brand/preview.png?v=2");

    const questions = faqPage.mainEntity as { "@type": string; name: string; acceptedAnswer: { text: string } }[];
    expect(questions).toHaveLength(5);
    expect(questions[0].name).toBe(faq[0].question);
    expect(questions[0].acceptedAnswer.text).toBe(faq[0].answerText);
  });

  test("buildHelpIndexStructuredData builds BreadcrumbList and CollectionPage with all 9 topics", () => {
    const graph = buildHelpIndexStructuredData(SITE, HELP_TOPICS, "Help overview");

    expect(graph["@context"]).toBe("https://schema.org");
    expect(graph["@graph"].map((node) => node["@type"])).toEqual(["BreadcrumbList", "CollectionPage"]);

    const collection = graph["@graph"][1];
    expect(collection.url).toBe("https://offroast.example/help");
    const mainEntity = collection.mainEntity as {
      "@type": string;
      numberOfItems: number;
      itemListElement: { position: number; name: string; description: string; url: string }[];
    };
    expect(mainEntity["@type"]).toBe("ItemList");
    expect(mainEntity.numberOfItems).toBe(9);
    expect(mainEntity.itemListElement).toHaveLength(9);
    expect(mainEntity.itemListElement[0]).toEqual({
      "@type": "ListItem",
      position: 1,
      name: HELP_TOPICS[0].title,
      description: HELP_TOPICS[0].summary,
      url: `https://offroast.example/help/${HELP_TOPICS[0].slug}`,
    });
  });

  test("buildHelpTopicStructuredData builds BreadcrumbList and TechArticle with section headings", () => {
    const topic = HELP_TOPICS[1];
    const headings = ["How is a rest window worked out?", "What moves a rest window?"];
    const graph = buildHelpTopicStructuredData(SITE, topic, headings);

    expect(graph["@graph"].map((node) => node["@type"])).toEqual(["BreadcrumbList", "TechArticle"]);

    const [breadcrumb, article] = graph["@graph"];
    expect((breadcrumb.itemListElement as unknown[]).length).toBe(3);
    expect(article.headline).toBe(topic.title);
    expect(article.description).toBe(topic.summary);
    expect(article.url).toBe(`https://offroast.example/help/${topic.slug}`);
    expect(article.articleSection).toEqual(headings);

    const noHeadingsGraph = buildHelpTopicStructuredData(SITE, topic, []);
    expect(noHeadingsGraph["@graph"][1]).not.toHaveProperty("articleSection");
  });

  test("buildChangelogStructuredData builds BreadcrumbList and CollectionPage with Article releases", () => {
    const graph = buildChangelogStructuredData(SITE, CHANGELOG, "What’s new in Off Roast.");

    expect(graph["@graph"].map((node) => node["@type"])).toEqual(["BreadcrumbList", "CollectionPage"]);

    const collection = graph["@graph"][1];
    expect(collection.url).toBe("https://offroast.example/changelog");
    const mainEntity = collection.mainEntity as {
      numberOfItems: number;
      itemListElement: { item: { "@type": string; headline: string; datePublished: string; url: string } }[];
    };
    expect(mainEntity.numberOfItems).toBe(CHANGELOG.length);
    expect(mainEntity.itemListElement[0].item["@type"]).toBe("Article");
    expect(mainEntity.itemListElement[0].item.headline).toBe(CHANGELOG[0].title);
    expect(mainEntity.itemListElement[0].item.datePublished).toBe(CHANGELOG[0].date);
    expect(mainEntity.itemListElement[0].item.url).toBe(
      `https://offroast.example/changelog#release-${CHANGELOG[0].id}`,
    );
  });

  test("buildDemoStructuredData builds BreadcrumbList and WebApplication for /demo", () => {
    const graph = buildDemoStructuredData(SITE);

    expect(graph["@graph"].map((node) => node["@type"])).toEqual(["BreadcrumbList", "WebApplication"]);

    const [breadcrumb, app] = graph["@graph"];
    expect((breadcrumb.itemListElement as { item: string }[])[1].item).toBe("https://offroast.example/demo");
    expect(app.url).toBe("https://offroast.example/demo");
    expect(app.isAccessibleForFree).toBe(true);
  });
});
