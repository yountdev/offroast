import { describe, expect, it, vi } from "vitest";
import { helpQuestions, renderHelp, slugify } from "../src/components/help/render";
import { HELP_GROUPS, HELP_TOPICS } from "../src/components/help/topics";

vi.mock("../src/lib/client", () => ({ route: (path: string) => path }));

describe("help content", () => {
  it("has a Markdown file for every topic", () => {
    for (const t of HELP_TOPICS) expect(renderHelp(t.slug), t.slug).not.toBe("");
  });

  it("gives every heading an anchor and routes app links", () => {
    const html = renderHelp("rest-windows");
    expect(html).toContain(
      '<h2 id="how-is-a-rest-window-worked-out" tabindex="-1">How is a rest window worked out?<a class="help-anchor" href="#how-is-a-rest-window-worked-out" aria-hidden="true" tabindex="-1">#</a></h2>',
    );
    expect(html).toContain('<a href="/settings/rest">Settings, Rest windows</a>');
    expect(html).not.toContain("app:");
  });

  it("fills the default windows table and drops unfilled placeholders", () => {
    const html = renderHelp("rest-windows");
    expect(html).toContain("Default windows, in days rested");
    expect(html).not.toContain("{{");
  });

  it("turns an embed placeholder into a marker for a component", () => {
    expect(renderHelp("rest-windows")).toContain("<!--embed:bar-->");
  });

  it("lists every h2 question with a working anchor", () => {
    const questions = helpQuestions();
    expect(questions.length).toBeGreaterThan(10);
    for (const q of questions) expect(renderHelp(q.slug), q.text).toContain(`id="${q.id}"`);
    expect(slugify("What’s the difference?")).toBe("what-s-the-difference");
  });
});

describe("help search sections", () => {
  it("makes one section per h2 with a matching anchor and plain text", async () => {
    const { helpSections } = await import("../src/components/help/render");
    const sections = helpSections();
    const up = sections.find((s) => s.title === "How does Up next pick a bag?");
    expect(up?.slug).toBe("queue");
    expect(up?.id).toBe("how-does-up-next-pick-a-bag");
    expect(up?.text).toContain("Sealed bags past peak");
    expect(up?.text).not.toMatch(/[*`<>]|\]\(/);
    expect(sections.every((s) => !s.text.includes("{{"))).toBe(true);
  });
});

describe("help search", () => {
  const find = async (q: string) => {
    const { createHelpIndex } = await import("../src/components/help/search");
    return createHelpIndex()
      .search(q)
      .map((r) => `${r.slug}#${r.id}`);
  };

  it("finds topics by what people would type", async () => {
    expect((await find("freeze"))[0]).toMatch(/^freezing#/);
    expect((await find("up next")).slice(0, 3)).toContain("queue#how-does-up-next-pick-a-bag");
    expect((await find("shipping tax"))[0]).toMatch(/^(prices|stats)#/);
  });

  it("tolerates a typo and a partial word", async () => {
    expect((await find("subscripton"))[0]).toBe("prices#how-do-subscriptions-work");
    expect((await find("agtr"))[0]).toMatch(/^(rest-windows|glossary)#/);
  });

  it("returns nothing for gibberish", async () => {
    expect(await find("zzzqqq")).toEqual([]);
  });
});

describe("popular questions", () => {
  it("each points at a real question", async () => {
    const { HELP_POPULAR } = await import("../src/components/help/topics");
    const questions = helpQuestions();
    for (const [slug, id] of HELP_POPULAR)
      expect(
        questions.some((q) => q.slug === slug && q.id === id),
        `${slug}#${id}`,
      ).toBe(true);
  });
});

it("serves the topic list and the privacy policy as Markdown", async () => {
  const { GET: topics } = await import("../src/pages/help/topics.json");
  const { GET: privacy } = await import("../src/pages/privacy.md");
  const context = { site: new URL("https://example.com"), url: new URL("https://example.com/") } as never;
  expect(await (await topics(context)).json()).toEqual({ groups: HELP_GROUPS });
  const text = await (await privacy(context)).text();
  expect(text).toMatch(/^# Privacy\n\n> Last updated \w+ \d+, \d{4}\n/);
  expect(text).toContain("(https://example.com/terms)");
  expect(text).not.toMatch(/\]\(\//);
});
