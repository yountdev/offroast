import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";

const PAGES_DIR = "src/pages";
const ROUTE_EXTENSIONS = new Set([".astro", ".ts", ".js"]);

/**
 * Every file under `src/pages/` must have a registered test file that exercises it.
 * Adding a new page without adding a test and registering it here fails CI.
 */
const TESTED_ROUTES: Record<string, string> = {
  "404.astro": "test/astro/landmarks.test.ts",
  "500.astro": "test/astro/error-page.test.ts",
  "account-deleted.astro": "test/astro/landmarks.test.ts",
  "add.astro": "test/astro/d1-routes.test.ts",
  "all.astro": "test/astro/d1-routes.test.ts",
  "api/bags/[id]/image.ts": "test/photo-upload.test.ts",
  "api/export.ts": "test/astro/d1-routes.test.ts",
  "api/restore.ts": "test/api-restore.test.ts",
  "api/v1/[...path].ts": "test/astro/d1-routes.test.ts",
  "bags/[id]/edit.astro": "test/astro/d1-routes.test.ts",
  "bags/[id]/index.astro": "test/astro/d1-routes.test.ts",
  "board.astro": "test/astro/d1-routes.test.ts",
  "changelog.astro": "test/astro/structured-data.test.ts",
  "closing.astro": "test/astro/d1-routes.test.ts",
  "demo.astro": "test/astro/landmarks.test.ts",
  "guidelines.astro": "test/astro/guidelines.test.ts",
  "help/[topic].astro": "test/astro/help-pages.test.ts",
  "help/[topic].md.ts": "test/astro/d1-routes.test.ts",
  "help/index.astro": "test/astro/help-pages.test.ts",
  "help/topics.json.ts": "test/help.test.ts",
  "in/changelog.astro": "test/astro/help-pages.test.ts",
  "in/help/[topic].astro": "test/astro/help-pages.test.ts",
  "in/help/index.astro": "test/astro/help-pages.test.ts",
  "in/privacy.astro": "test/astro/help-pages.test.ts",
  "in/terms.astro": "test/astro/help-pages.test.ts",
  "index.astro": "test/astro/structured-data.test.ts",
  "llms-full.txt.ts": "test/astro/d1-routes.test.ts",
  "login.astro": "test/astro/preview-pages.test.ts",
  "login/email.astro": "test/astro/preview-pages.test.ts",
  "orders/[id].astro": "test/astro/d1-routes.test.ts",
  "privacy.astro": "test/astro/d1-routes.test.ts",
  "privacy.md.ts": "test/help.test.ts",
  "queue.astro": "test/astro/d1-routes.test.ts",
  "r/[code].astro": "test/astro/d1-routes.test.ts",
  "rewind.astro": "test/astro/d1-routes.test.ts",
  "roasters.astro": "test/astro/d1-routes.test.ts",
  "robots.txt.ts": "test/public-files.test.ts",
  "settings/[list].astro": "test/astro/d1-routes.test.ts",
  "settings/account.astro": "test/astro/d1-routes.test.ts",
  "settings/app.astro": "test/astro/d1-routes.test.ts",
  "settings/bags.astro": "test/astro/d1-routes.test.ts",
  "settings/data.astro": "test/astro/d1-routes.test.ts",
  "settings/general.astro": "test/astro/d1-routes.test.ts",
  "settings/index.astro": "test/astro/d1-routes.test.ts",
  "settings/prices.astro": "test/astro/d1-routes.test.ts",
  "settings/rest.astro": "test/astro/d1-routes.test.ts",
  "settings/tags.astro": "test/astro/d1-routes.test.ts",
  "signup.astro": "test/astro/preview-pages.test.ts",
  "signup/email.astro": "test/astro/preview-pages.test.ts",
  "sitemap.xml.ts": "test/public-files.test.ts",
  "stats.astro": "test/astro/d1-routes.test.ts",
  "tags.astro": "test/astro/d1-routes.test.ts",
  "terms.astro": "test/astro/d1-routes.test.ts",
  "welcome.astro": "test/astro/d1-routes.test.ts",
};

function discoverRoutes(dir: string): string[] {
  const routes: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      routes.push(...discoverRoutes(full));
    } else if (entry.isFile()) {
      const ext = entry.name.slice(entry.name.lastIndexOf("."));
      if (ROUTE_EXTENSIONS.has(ext)) {
        routes.push(relative(PAGES_DIR, full).replaceAll("\\", "/"));
      }
    }
  }
  return routes.sort();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasExplicitRouteReference(source: string, route: string): boolean {
  const candidates = route.endsWith(".astro")
    ? [`${PAGES_DIR}/${route}`]
    : [`${PAGES_DIR}/${route}`, `${PAGES_DIR}/${route.replace(/\.(ts|js)$/, "")}`];
  return candidates.some((candidate) =>
    new RegExp(`["'\`](?:\\.\\.\\/)*${escapeRegExp(candidate)}["'\`]`).test(source),
  );
}

describe("src/pages route-inventory guard", () => {
  test("every route file under src/pages/ has a registered test entry", () => {
    const discovered = discoverRoutes(PAGES_DIR);
    const registered = Object.keys(TESTED_ROUTES).sort();

    const missing = discovered.filter((route) => !(route in TESTED_ROUTES));
    const stale = registered.filter((route) => !discovered.includes(route));

    expect(missing, `Untested route(s) under ${PAGES_DIR}: ${missing.join(", ")}`).toEqual([]);
    expect(stale, `Stale route-inventory entry(ies) not found under ${PAGES_DIR}: ${stale.join(", ")}`).toEqual([]);
  });

  test("every registered test file exists and explicitly references its route", () => {
    const fileCache = new Map<string, string>();
    for (const [route, testFile] of Object.entries(TESTED_ROUTES)) {
      expect(existsSync(testFile), `Missing test file ${testFile} for route ${route}`).toBe(true);
      let source = fileCache.get(testFile);
      if (source === undefined) {
        source = readFileSync(testFile, "utf8");
        fileCache.set(testFile, source);
      }
      expect(
        hasExplicitRouteReference(source, route),
        `Expected ${testFile} to explicitly reference ${PAGES_DIR}/${route}`,
      ).toBe(true);
    }
  });

  test("rejects bare route stems and requires explicit src/pages/<route> paths", () => {
    const bareStemSource = `
      // login, signup, index, add, all
      const items = ["add", "all", "index", "login", "signup"];
      // src/pages/add.astro (unquoted comment)
    `;
    for (const route of ["add.astro", "all.astro", "index.astro", "login.astro", "signup.astro"]) {
      expect(hasExplicitRouteReference(bareStemSource, route), route).toBe(false);
    }

    expect(hasExplicitRouteReference(`renderPage("../../src/pages/add.astro")`, "add.astro")).toBe(true);
    expect(hasExplicitRouteReference(`import { GET } from "../src/pages/api/export";`, "api/export.ts")).toBe(true);
    expect(hasExplicitRouteReference(`import { GET } from "../src/pages/api/export.ts";`, "api/export.ts")).toBe(true);
    expect(hasExplicitRouteReference(`import { GET } from "../src/pages/add";`, "add.astro")).toBe(false);
  });
});
