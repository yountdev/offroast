import type { APIRoute } from "astro";
import { HELP_TOPICS } from "../components/help/topics";
import { LATEST_CHANGELOG_ENTRY } from "../data/changelog";

export const prerender = true;

/** Only pages search engines may list. Legal and sign-in pages are noindex. */
const PAGES = ["/", "/demo", "/changelog", "/help", ...HELP_TOPICS.map((t) => `/help/${t.slug}`)];
const BUILT_DATE = __APP_BUILT_AT__.slice(0, 10);
const CHANGELOG_DATE = LATEST_CHANGELOG_ENTRY?.date ?? BUILT_DATE;
const lastmodFor = (path: string) => (path === "/changelog" ? CHANGELOG_DATE : BUILT_DATE);

export const GET: APIRoute = ({ site, url }) =>
  new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${PAGES.map((path) => `  <url><loc>${new URL(path, site ?? url).href}</loc><lastmod>${lastmodFor(path)}</lastmod></url>`).join("\n")}\n</urlset>\n`,
    { headers: { "Content-Type": "application/xml; charset=utf-8" } },
  );
