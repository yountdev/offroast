import { existsSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { CLIENT_DIR } from "../src/integrations/build-output.mjs";

const PAGES = ["/", "/login", "/signup", "/help", "/changelog"];
/** Prerendered, so it loads even in maintenance. */
const STATIC_PAGE = "/demo";
const API = "/api/v1/bags";

/**
 * Lists what's wrong with the live site. Never names the domain, which is a secret in CI.
 * @param {{ origin: string; maintenance: boolean; inBuild: (path: string) => boolean; get?: typeof fetch }} options
 */
export async function siteProblems({ origin, maintenance, inBuild, get = fetch }) {
  /** @param {string} path */
  const load = (path) => get(new URL(path, origin), { redirect: "manual", signal: AbortSignal.timeout(10_000) });
  /** @param {string} path @param {number} status */
  const check = async (path, status) => {
    try {
      const res = await load(path);
      const body = await res.text();
      return res.status === status ? { body } : { problem: `${path} returned ${res.status}, not ${status}` };
    } catch (err) {
      return { problem: `${path} didn't load (${err instanceof Error ? err.name : "unknown error"})` };
    }
  };

  /** @type {string[]} */
  const problems = [];
  /** @type {Set<string>} */
  const assets = new Set();
  const paths = maintenance ? PAGES : [...PAGES, STATIC_PAGE];
  const pages = await Promise.all(paths.map((path) => check(path, maintenance ? 503 : 200)));
  for (const [i, { body, problem }] of pages.entries()) {
    if (problem) problems.push(problem);
    else if (!body?.includes(maintenance ? "Down for maintenance" : "Off Roast"))
      problems.push(`${paths[i]} has the wrong content`);
    if (maintenance) continue;
    for (const [asset] of body?.matchAll(/\/_astro\/[\w.@~-]+\.(?:js|css)\b/g) ?? []) assets.add(asset);
  }
  const api = await check(API, maintenance ? 503 : 401);
  if (api.problem) problems.push(api.problem);
  if (maintenance) return problems;

  if (!assets.size) problems.push("The pages link no scripts or styles");
  const loaded = await Promise.all(
    [...assets].map(async (path) => (inBuild(path) ? check(path, 200) : { problem: `${path} isn't in this build` })),
  );
  for (const { problem } of loaded) if (problem) problems.push(problem);
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const origin = process.env.SITE_URL;
  if (!origin) throw new Error("Set SITE_URL");
  const { env } = JSON.parse(readFileSync(".cloudflare/output/v1/workers/default/worker.config.json", "utf8"));
  const maintenance = env.MAINTENANCE?.value === "1";
  /** @type {string[]} */
  let problems = [];
  // A new version can take a moment to reach every location.
  for (let attempt = 0; attempt < 6; attempt++) {
    if (attempt) await sleep(10_000);
    problems = await siteProblems({ origin, maintenance, inBuild: (path) => existsSync(`${CLIENT_DIR}${path}`) });
    if (!problems.length) break;
  }
  if (problems.length) {
    console.error(`The deploy finished, but the live site has problems:\n${problems.join("\n")}`);
    console.error('To go back to the last version, see "Roll back a bad deploy" in docs/incident.md.');
    process.exit(1);
  }
  console.log(maintenance ? "The live site is in maintenance, as configured." : "The live site loads.");
}
