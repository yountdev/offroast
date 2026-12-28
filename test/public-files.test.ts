import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { allHelpMarkdown, helpMarkdown } from "../src/components/help/markdown";
import { HELP_TOPICS, helpTopic } from "../src/components/help/topics";
import { LATEST_CHANGELOG_ENTRY } from "../src/data/changelog";
import { GET as robots } from "../src/pages/robots.txt";
import { GET as sitemap } from "../src/pages/sitemap.xml";

vi.mock("../src/lib/client", () => ({ route: (path: string) => path }));

const file = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8");
const site = new URL("https://example.com");

const robotsResponse = await robots({ site, url: site } as Parameters<typeof robots>[0]);
const robotsText = await robotsResponse.text();

// The longest matching rule wins, as in RFC 9309.
const rules = [...robotsText.matchAll(/^(Allow|Disallow): (\S+)$/gm)].map(([, kind, path]) => ({
  allow: kind === "Allow",
  length: path.length,
  pattern: new RegExp(`^${path.replace(/[.*+?^{}()|[\]\\]/g, "\\$&").replaceAll("\\*", ".*")}`),
}));
const allowed = (path: string) =>
  rules.filter((r) => r.pattern.test(path)).sort((a, b) => b.length - a.length)[0]?.allow ?? true;

it("generates robots.txt with a Sitemap URL matching Astro.site", async () => {
  expect(robotsResponse.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
  expect(robotsText).toContain("Sitemap: https://example.com/sitemap.xml\n");

  const staging = new URL("https://staging.offroast.example");
  const stagingResponse = await robots({ site: staging, url: site } as Parameters<typeof robots>[0]);
  expect(await stagingResponse.text()).toContain("Sitemap: https://staging.offroast.example/sitemap.xml\n");
});

it("lets crawlers read every page llms.txt and the sitemap list", async () => {
  const listed = [...file("llms.txt").matchAll(/\]\((\/[^)]*)\)/g)].map((m) => m[1]);
  for (const t of HELP_TOPICS) expect(listed).toContain(`/help/${t.slug}.md`);
  const response = await sitemap({ site, url: site } as Parameters<typeof sitemap>[0]);
  const xml = await response.text();
  const entries = [...xml.matchAll(/<url><loc>([^<]+)<\/loc><lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod><\/url>/g)].map(
    ([, loc, lastmod]) => ({ path: new URL(loc).pathname, lastmod }),
  );
  const mapped = entries.map((e) => e.path);
  expect(entries).toHaveLength((xml.match(/<url>/g) ?? []).length);
  expect(mapped).toContain("/help/freezing");
  expect(entries.find((e) => e.path === "/changelog")?.lastmod).toBe(LATEST_CHANGELOG_ENTRY?.date);
  expect(entries.find((e) => e.path === "/demo")?.lastmod).toBe(__APP_BUILT_AT__.slice(0, 10));
  expect(entries.find((e) => e.path === "/")?.lastmod).toBe(__APP_BUILT_AT__.slice(0, 10));
  for (const path of [...listed, ...mapped, "/llms.txt", "/sitemap.xml"]) expect(allowed(path), path).toBe(true);
});

it("keeps crawlers out of everything else", () => {
  for (const path of ["/login", "/settings", "/bags/1", "/api/export", "/guidelines", "/demo-other", "/?x=1"])
    expect(allowed(path), path).toBe(false);
});

it("writes every help topic as plain Markdown", () => {
  for (const t of HELP_TOPICS) {
    const text = helpMarkdown(t, site);
    expect(text.startsWith(`# ${t.title}\n`)).toBe(true);
    expect(text, t.slug).not.toMatch(/\{\{|app:|<\/?[a-z]|\]\(\//);
  }
  const rest = helpMarkdown(helpTopic("rest-windows")!, site);
  expect(rest).toContain("| Roast level | Ready | Peak | Agtron |");
  expect(rest).toContain("**Rest windows are rough estimates");
  expect(rest).toContain("(https://example.com/settings/rest)");
  expect(helpMarkdown(helpTopic("glossary")!, site)).toContain("(https://example.com/help/freezing.md)");
  expect(allHelpMarkdown(site).match(/^# /gm)).toHaveLength(HELP_TOPICS.length);
});
