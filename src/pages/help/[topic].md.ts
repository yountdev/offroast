import type { APIRoute } from "astro";
import { helpMarkdown } from "../../components/help/markdown";
import { HELP_TOPICS, type HelpTopic } from "../../components/help/topics";

export const prerender = true;
export const getStaticPaths = () => HELP_TOPICS.map((topic) => ({ params: { topic: topic.slug }, props: { topic } }));

export const GET: APIRoute<{ topic: HelpTopic }> = ({ props, site, url }) =>
  new Response(helpMarkdown(props.topic, site ?? url), { headers: { "Content-Type": "text/markdown; charset=utf-8" } });
