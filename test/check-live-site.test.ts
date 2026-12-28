import { expect, test } from "vitest";
import { siteProblems } from "../scripts/check-live-site.mjs";

const PAGE = '<title>Off Roast</title><script src="/_astro/app.abc.js"></script>';

function site(overrides: Record<string, [number, string]> = {}) {
  return (async (input: URL) => {
    const [status, body] =
      overrides[input.pathname] ??
      (input.pathname.startsWith("/api/") ? [401, "{}"] : [200, input.pathname.startsWith("/_astro/") ? "" : PAGE]);
    return new Response(body, { status });
  }) as unknown as typeof fetch;
}
const options = { origin: "https://coffee.example.com", maintenance: false, inBuild: () => true };

test("a working site has no problems", async () => {
  expect(await siteProblems({ ...options, get: site() })).toEqual([]);
});

test("reports broken pages, a broken API and missing assets without naming the domain", async () => {
  const get = site({ "/login": [500, ""], "/api/v1/bags": [500, ""], "/_astro/app.abc.js": [404, ""] });
  const problems = await siteProblems({ ...options, get });
  expect(problems).toEqual([
    "/login returned 500, not 200",
    "/api/v1/bags returned 500, not 401",
    "/_astro/app.abc.js returned 404, not 200",
  ]);
  expect(problems.join()).not.toContain("example.com");
});

test("reports pages from another build and pages that never answer", async () => {
  expect(await siteProblems({ ...options, inBuild: () => false, get: site() })).toEqual([
    "/_astro/app.abc.js isn't in this build",
  ]);
  const get = (async () => {
    throw new TypeError("fetch failed for coffee.example.com");
  }) as typeof fetch;
  expect(await siteProblems({ ...options, get })).toContain("/ didn't load (TypeError)");
});

test("expects the maintenance page only when the build turns maintenance on", async () => {
  // The demo is prerendered, so Cloudflare serves it without running the Worker.
  const down = (async (input: URL) =>
    input.pathname === "/demo"
      ? new Response(PAGE)
      : new Response("Down for maintenance", { status: 503 })) as unknown as typeof fetch;
  expect(await siteProblems({ ...options, maintenance: true, get: down })).toEqual([]);
  expect(await siteProblems({ ...options, get: down })).toContain("/ returned 503, not 200");
  expect(await siteProblems({ ...options, maintenance: true, get: site() })).toContain("/ returned 200, not 503");
});
