import type { APIRoute } from "astro";

export const prerender = true;

const RULES = [
  "User-agent: *",
  "Content-Signal: search=yes, ai-input=yes, ai-train=yes",
  "Allow: /$",
  "Allow: /?ref=",
  "Allow: /r/",
  "Allow: /demo$",
  "Allow: /signup$",
  "Allow: /demo-bags/",
  "Allow: /help$",
  "Allow: /help/",
  "Allow: /changelog$",
  "Allow: /privacy$",
  "Allow: /terms$",
  "Allow: /llms.txt$",
  "Allow: /llms-full.txt$",
  "Allow: /sitemap.xml$",
  "Allow: /brand/",
  "Allow: /_astro/",
  "Disallow: /",
].join("\n");

export const GET: APIRoute = ({ site, url }) =>
  new Response(`${RULES}\n\nSitemap: ${new URL("/sitemap.xml", site ?? url).href}\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
