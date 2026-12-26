import { Marked, type Tokens } from "marked";
import { route } from "../../lib/client";
import { AGTRON_RANGE, DEFAULT_REST_CONFIG, ROAST_LEVELS, ROAST_LEVEL_LABEL } from "../../shared/rest-window";
import { HELP_TOPICS } from "./topics";

const files = import.meta.glob("../../content/help/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const sources = new Map(Object.entries(files).map(([path, text]) => [path.split("/").pop()!.replace(/\.md$/, ""), text]));

export const helpSource = (slug: string) => sources.get(slug) ?? "";

export const slugify = (text: string) =>
  text
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/&[a-z]+;/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const marked = new Marked({
  renderer: {
    heading({ tokens, depth }: Tokens.Heading) {
      const text = this.parser.parseInline(tokens);
      const id = slugify(text);
      return `<h${depth} id="${id}" tabindex="-1"><a class="help-anchor" href="#${id}" aria-hidden="true" tabindex="-1">#</a>${text}</h${depth}>\n`;
    },
    link({ href, tokens }: Tokens.Link) {
      const text = this.parser.parseInline(tokens);
      return href.startsWith("app:") ? `<a href="${escapeHtml(route(href.slice(4)))}">${text}</a>` : `<a href="${escapeHtml(href)}">${text}</a>`;
    },
  },
});

function restDefaults() {
  const rows = ROAST_LEVELS.map((level) => {
    const w = DEFAULT_REST_CONFIG.windows[level];
    const [a, b] = AGTRON_RANGE[level];
    return `<tr><th scope="row">${ROAST_LEVEL_LABEL[level]}</th><td>${w.ready}</td><td>${w.peak_start} to ${w.peak_end}</td><td>${a} to ${b}</td></tr>`;
  }).join("");
  return `<div class="help-table help-table-numbers"><table><caption>Default windows, in days rested</caption><thead><tr><th scope="col">Roast level</th><th scope="col">Ready</th><th scope="col">Peak</th><th scope="col">Agtron</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

export function renderHelp(slug: string): string {
  const source = sources.get(slug);
  if (source === undefined) return "";
  const html = marked.parse(source, { async: false }) as string;
  return html
    .replace(/<p>\{\{embed:([a-z-]+)\}\}<\/p>/g, "<!--embed:$1-->")
    .replace(/<p>\{\{rest-defaults\}\}<\/p>/g, restDefaults);
}

export type HelpPart = { html: string } | { embed: string };

/** Splits rendered help at its embed markers, so each embed can be a real component. */
export function helpParts(html: string): HelpPart[] {
  return html
    .split(/<!--embed:([a-z-]+)-->/)
    .map((piece, i): HelpPart => (i % 2 ? { embed: piece } : { html: piece }))
    .filter((p) => "embed" in p || p.html.trim() !== "");
}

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
    return [...source.matchAll(/^## (.+\?)\s*$/gm)].map((m) => ({ slug: t.slug, topic: t.title, id: slugify(m[1]), text: m[1] }));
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
      return { id: slugify(heading), slug: t.slug, topic: t.title, title: heading.trim(), text: plain(body.join("\n")) };
    });
    const lead = plain(intro);
    if (lead) sections.unshift({ id: "", slug: t.slug, topic: t.title, title: t.title, text: lead });
    return sections;
  });
}
