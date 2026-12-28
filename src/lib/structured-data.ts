import type { HelpTopic } from "../components/help/topics";
import type { LandingFaqItem } from "../components/landing/faq";
import type { ChangelogEntry } from "../data/changelog";

export type StructuredDataNode = Record<string, unknown> & { "@type": string };

export interface StructuredDataGraph {
  "@context": "https://schema.org";
  "@graph": StructuredDataNode[];
}

export interface BreadcrumbItem {
  name: string;
  path: string;
}

const APP_NAME = "Off Roast";
const APP_DESCRIPTION =
  "Compare how long your coffees have rested, pause the count in the freezer, and see how many weeks of coffee you have on hand.";
const DEMO_DESCRIPTION =
  "Try Off Roast with sample coffees. Track rest days, freeze bags, and plan what to brew next. Edits stay in your browser.";

export function resolveCanonicalUrl(path: string, site: URL | string): string {
  return new URL(path, site).href;
}

/**
 * Serializes a JSON-LD graph for inline `<script type="application/ld+json">` embedding.
 * Escapes `<` and Unicode line separators so dynamic text can never break out of the script element.
 */
export function serializeStructuredData(data: StructuredDataGraph): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function websiteReference(site: URL | string): StructuredDataNode {
  const homeUrl = resolveCanonicalUrl("/", site);
  return {
    "@type": "WebSite",
    "@id": `${homeUrl}#website`,
    name: APP_NAME,
    url: homeUrl,
  };
}

function organizationNode(site: URL | string): StructuredDataNode {
  return {
    "@type": "Organization",
    name: APP_NAME,
    url: resolveCanonicalUrl("/", site),
  };
}

export function buildBreadcrumbList(items: readonly BreadcrumbItem[], site: URL | string): StructuredDataNode {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: resolveCanonicalUrl(item.path, site),
    })),
  };
}

export function buildLandingStructuredData(
  site: URL | string,
  faqItems: readonly Pick<LandingFaqItem, "question" | "answerText">[],
): StructuredDataGraph {
  const homeUrl = resolveCanonicalUrl("/", site);
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        ...websiteReference(site),
        description: APP_DESCRIPTION,
      },
      {
        "@type": "WebApplication",
        "@id": `${homeUrl}#app`,
        name: APP_NAME,
        url: homeUrl,
        applicationCategory: "LifestyleApplication",
        operatingSystem: "Any",
        browserRequirements: "Requires JavaScript",
        description: APP_DESCRIPTION,
        isAccessibleForFree: true,
        image: resolveCanonicalUrl("/brand/preview.png?v=2", site),
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
        },
      },
      {
        "@type": "FAQPage",
        "@id": `${homeUrl}#faq`,
        url: homeUrl,
        mainEntity: faqItems.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answerText,
          },
        })),
      },
    ],
  };
}

export function buildHelpIndexStructuredData(
  site: URL | string,
  topics: readonly HelpTopic[],
  description: string,
): StructuredDataGraph {
  const helpUrl = resolveCanonicalUrl("/help", site);
  return {
    "@context": "https://schema.org",
    "@graph": [
      buildBreadcrumbList(
        [
          { name: APP_NAME, path: "/" },
          { name: "Help", path: "/help" },
        ],
        site,
      ),
      {
        "@type": "CollectionPage",
        "@id": `${helpUrl}#collection`,
        name: "Help",
        description,
        url: helpUrl,
        isPartOf: websiteReference(site),
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: topics.length,
          itemListElement: topics.map((topic, index) => ({
            "@type": "ListItem",
            position: index + 1,
            name: topic.title,
            description: topic.summary,
            url: resolveCanonicalUrl(`/help/${topic.slug}`, site),
          })),
        },
      },
    ],
  };
}

export function buildHelpTopicStructuredData(
  site: URL | string,
  topic: HelpTopic,
  sectionHeadings: readonly string[],
): StructuredDataGraph {
  const topicPath = `/help/${topic.slug}`;
  const topicUrl = resolveCanonicalUrl(topicPath, site);
  const publisher = organizationNode(site);

  return {
    "@context": "https://schema.org",
    "@graph": [
      buildBreadcrumbList(
        [
          { name: APP_NAME, path: "/" },
          { name: "Help", path: "/help" },
          { name: topic.title, path: topicPath },
        ],
        site,
      ),
      {
        "@type": "TechArticle",
        "@id": `${topicUrl}#article`,
        headline: topic.title,
        name: topic.title,
        description: topic.summary,
        url: topicUrl,
        mainEntityOfPage: topicUrl,
        inLanguage: "en",
        isPartOf: websiteReference(site),
        author: publisher,
        publisher,
        ...(sectionHeadings.length > 0 ? { articleSection: [...sectionHeadings] } : {}),
      },
    ],
  };
}

export function buildChangelogStructuredData(
  site: URL | string,
  entries: readonly ChangelogEntry[],
  description: string,
): StructuredDataGraph {
  const changelogUrl = resolveCanonicalUrl("/changelog", site);
  return {
    "@context": "https://schema.org",
    "@graph": [
      buildBreadcrumbList(
        [
          { name: APP_NAME, path: "/" },
          { name: "Changelog", path: "/changelog" },
        ],
        site,
      ),
      {
        "@type": "CollectionPage",
        "@id": `${changelogUrl}#collection`,
        name: "Changelog",
        description,
        url: changelogUrl,
        isPartOf: websiteReference(site),
        mainEntity: {
          "@type": "ItemList",
          numberOfItems: entries.length,
          itemListElement: entries.map((entry, index) => ({
            "@type": "ListItem",
            position: index + 1,
            item: {
              "@type": "Article",
              headline: entry.title,
              datePublished: entry.date,
              url: `${changelogUrl}#release-${entry.id}`,
              description: entry.highlights.map((h) => `${h.lead}. ${h.body}`).join(" "),
            },
          })),
        },
      },
    ],
  };
}

export function buildDemoStructuredData(site: URL | string): StructuredDataGraph {
  const demoUrl = resolveCanonicalUrl("/demo", site);
  return {
    "@context": "https://schema.org",
    "@graph": [
      buildBreadcrumbList(
        [
          { name: APP_NAME, path: "/" },
          { name: "Demo", path: "/demo" },
        ],
        site,
      ),
      {
        "@type": "WebApplication",
        "@id": `${demoUrl}#app`,
        name: `${APP_NAME} Demo`,
        url: demoUrl,
        applicationCategory: "LifestyleApplication",
        operatingSystem: "Any",
        browserRequirements: "Requires JavaScript",
        description: DEMO_DESCRIPTION,
        isAccessibleForFree: true,
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
        },
      },
    ],
  };
}
