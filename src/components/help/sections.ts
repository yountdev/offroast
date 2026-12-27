import { HELP_TOPICS } from "./topics";

const files = import.meta.glob("../../content/help/*.md", { query: "?raw", import: "default", eager: true }) as Record<
  string,
  string
>;
const sources = new Map(
  Object.entries(files).map(([path, text]) => [path.split("/").pop()!.replace(/\.md$/, ""), text]),
);

export const helpSource = (slug: string) => sources.get(slug) ?? "";

export const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z]+;/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export interface HelpQuestion {
  slug: string;
  topic: string;
  id: string;
  text: string;
}

/** Every h2 phrased as a question, in topic order, for the index. */
export function helpQuestions(): HelpQuestion[] {
  return HELP_TOPICS.flatMap((t) => {
    const source = sources.get(t.slug) ?? "";
    return [...source.matchAll(/^## (.+\?)\s*$/gm)].map((m) => ({
      slug: t.slug,
      topic: t.title,
      id: slugify(m[1]),
      text: m[1],
    }));
  });
}

export interface HelpSection {
  id: string;
  slug: string;
  topic: string;
  title: string;
  text: string;
}

const plain = (md: string) =>
  md
    .replace(/\{\{[a-z:-]+\}\}/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`]/g, "")
    .replace(/^\s*(?:[-]|\d+\.)\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();

/** One searchable section per h2, plus any text before the first h2 under the topic's own title. */
export function helpSections(): HelpSection[] {
  return HELP_TOPICS.flatMap((t) => {
    const source = sources.get(t.slug) ?? "";
    const [intro, ...parts] = source.split(/^## /m);
    const sections: HelpSection[] = parts.map((part) => {
      const [heading, ...body] = part.split("\n");
      return {
        id: slugify(heading),
        slug: t.slug,
        topic: t.title,
        title: heading.trim(),
        text: plain(body.join("\n")),
      };
    });
    const lead = plain(intro);
    if (lead) sections.unshift({ id: "", slug: t.slug, topic: t.title, title: t.title, text: lead });
    return sections;
  });
}
