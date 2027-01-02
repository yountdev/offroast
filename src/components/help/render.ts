import { Marked, type Tokens } from "marked";
import { route } from "../../lib/client";
import { ICONS, type IconName, renderIconSvg } from "../../shared/icons";
import { AGTRON_RANGE, DEFAULT_REST_CONFIG, ROAST_LEVELS, ROAST_LEVEL_LABEL } from "../../shared/rest-window";
import { helpSource, slugify } from "./sections";

export { helpSource, slugify } from "./sections";
/** @internal */
export { helpQuestions, helpSections } from "./sections";

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const marked = new Marked({
  renderer: {
    heading({ tokens, depth }: Tokens.Heading) {
      const text = this.parser.parseInline(tokens);
      const id = slugify(text);
      return `<h${depth} id="${id}" tabindex="-1">${text}<a class="help-anchor" href="#${id}" aria-hidden="true" tabindex="-1">#</a></h${depth}>\n`;
    },
    link({ href, tokens }: Tokens.Link) {
      const text = this.parser.parseInline(tokens);
      return href.startsWith("app:")
        ? `<a href="${escapeHtml(route(href.slice(4)))}">${text}</a>`
        : `<a href="${escapeHtml(href)}">${text}</a>`;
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
  const source = helpSource(slug);
  if (!source) return "";
  const html = marked.parse(source, { async: false }) as string;
  return html
    .replace(/<p>\{\{embed:([a-z-]+)\}\}<\/p>/g, "<!--embed:$1-->")
    .replace(/<p>\{\{rest-defaults\}\}<\/p>/g, restDefaults)
    .replace(
      /<span class="help-notice-icon" data-help-icon="([a-z-]+)" aria-hidden="true"><\/span>/g,
      (match, name: string) => (name in ICONS ? renderIconSvg(name as IconName, "help-notice-icon") : match),
    );
}

export type HelpPart = { html: string } | { embed: string };

/** Splits rendered help at its embed markers, so each embed can be a real component. */
export function helpParts(html: string): HelpPart[] {
  return html
    .split(/<!--embed:([a-z-]+)-->/)
    .map((piece, i): HelpPart => (i % 2 ? { embed: piece } : { html: piece }))
    .filter((p) => "embed" in p || p.html.trim() !== "");
}
