import type { APIRoute } from "astro";
import { privacyMarkdown } from "../components/help/markdown";
import { PRIVACY_UPDATED } from "../content/legal/dates";
import source from "../content/legal/privacy.md?raw";

export const prerender = true;

export const GET: APIRoute = ({ site, url }) =>
  new Response(privacyMarkdown(source, PRIVACY_UPDATED, site ?? url), {
    headers: { "Content-Type": "text/markdown; charset=utf-8" },
  });
