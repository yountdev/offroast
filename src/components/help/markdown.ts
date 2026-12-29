import { AGTRON_RANGE, DEFAULT_REST_CONFIG, ROAST_LEVELS, ROAST_LEVEL_LABEL } from "../../shared/rest-window";
import { helpSource } from "./render";
import { HELP_TOPICS, type HelpTopic } from "./topics";

const REST_BAR =
  "The rest bar is on each bag’s page. Its light section is Ready, its dark section is Peak, and the tick is today.";

const restDefaults = () =>
  [
    "Default windows, in days rested:",
    "",
    "| Roast level | Ready | Peak | Agtron |",
    "| --- | --- | --- | --- |",
    ...ROAST_LEVELS.map((level) => {
      const w = DEFAULT_REST_CONFIG.windows[level];
      const [a, b] = AGTRON_RANGE[level];
      return `| ${ROAST_LEVEL_LABEL[level]} | ${w.ready} | ${w.peak_start} to ${w.peak_end} | ${a} to ${b} |`;
    }),
  ].join("\n");

const absoluteLinks = (markdown: string, site: URL) =>
  markdown.replace(
    /\]\((?:app:)?(\/[^)]*)\)/g,
    (_, path: string) => `](${new URL(/^\/help\/[\w-]+$/.test(path) ? `${path}.md` : path, site).href})`,
  );

export function privacyMarkdown(source: string, updated: string, site: URL): string {
  const body = absoluteLinks(source, site).trim();
  return `# Privacy\n\n> Last updated ${updated}\n\nWeb page: ${new URL("/privacy", site).href}\n\n${body}\n`;
}

/** A help topic as plain Markdown, for readers that don't want the page around it. */
export function helpMarkdown(topic: HelpTopic, site: URL): string {
  const source = helpSource(topic.slug)
    .replace(/^<.*>\n/gm, "")
    .replace("{{rest-defaults}}", restDefaults)
    .replace("{{embed:bar}}", REST_BAR)
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const body = absoluteLinks(source, site);
  return `# ${topic.title}\n\n> ${topic.summary}\n\nWeb page: ${new URL(`/help/${topic.slug}`, site).href}\n\n${body}\n`;
}

export const allHelpMarkdown = (site: URL) => HELP_TOPICS.map((topic) => helpMarkdown(topic, site)).join("\n---\n\n");
