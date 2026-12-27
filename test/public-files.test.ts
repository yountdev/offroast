import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { allHelpMarkdown, helpMarkdown } from "../src/components/help/markdown";
import { HELP_TOPICS, helpTopic } from "../src/components/help/topics";
import { GET as sitemap } from "../src/pages/sitemap.xml";

vi.mock("../src/lib/client", () => ({ route: (path: string) => path }));

const file = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url), "utf8");
const site = new URL("https://example.com");

// The longest matching rule wins, as in RFC 9309.
const rules = [...file("robots.txt").matchAll(/^(Allow|Disallow): (\S+)$/gm)].map(([, kind, path]) => ({
  allow: kind === "Allow",
  length: path.length,
  pattern: new RegExp(`^${path.replace(/[.*+?^{}()|[\]\\]/g, "\\$&").replaceAll("\\*", ".*")}`),
}));
const allowed = (path: string) =>
  rules.filter((r) => r.pattern.test(path)).sort((a, b) => b.length - a.length)[0]?.allow ?? true;

it("lets crawlers read every page llms.txt and the sitemap list", async () => {
  const listed = [...file("llms.txt").matchAll(/\]\((\/[^)]*)\)/g)].map((m) => m[1]);
  for (const t of HELP_TOPICS) expect(listed).toContain(`/help/${t.slug}.md`);
  const response = await sitemap({ site, url: site } as Parameters<typeof sitemap>[0]);
  const mapped = [...(await response.text()).matchAll(/<loc>([^<]+)</g)].map((m) => new URL(m[1]).pathname);
  expect(mapped).toContain("/help/freezing");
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
