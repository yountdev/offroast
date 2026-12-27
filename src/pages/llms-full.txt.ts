import type { APIRoute } from "astro";
import { allHelpMarkdown } from "../components/help/markdown";

export const prerender = true;

export const GET: APIRoute = ({ site, url }) =>
  new Response(`# Off Roast help\n\nEvery help topic in one file.\n\n---\n\n${allHelpMarkdown(site ?? url)}`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
