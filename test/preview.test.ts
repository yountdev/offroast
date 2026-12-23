import { readFileSync } from "node:fs";
import { createContext } from "astro/middleware";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { pageMode } from "../src/lib/auth/users";
import { SESSION_COOKIE } from "../src/lib/auth/sessions";
import { isPreview, previewState } from "../src/lib/preview";
import { onRequest } from "../src/middleware";

const { env } = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("astro:actions", () => ({ getActionContext: () => ({}) }));
vi.mock("astro:middleware", () => import("astro/middleware"));
vi.mock("cloudflare:workers", () => ({ env }));

const prepare = vi.fn(() => ({ bind: () => ({ first: async () => null }), first: async () => null }));
const live = { DB: { prepare }, RP_ID: "offroast.example" };

function setUp(built: boolean, vars: object) {
  vi.stubGlobal("__DEMO_PREVIEW__", built ? { pr: "7", sha: "abc1234" } : null);
  for (const key of Object.keys(env)) delete env[key];
  Object.assign(env, vars);
}

async function visit(path: string, init?: RequestInit, routePattern = "") {
  const context = createContext({ request: new Request(new URL(path, "https://pr-7.beta.example"), init), defaultLocale: "" });
  Object.defineProperty(context, "routePattern", { value: routePattern });
  const next = vi.fn(async () => new Response("Rendered"));
  const response = (await onRequest(context, next)) as Response;
  return { context, next, response };
}

beforeEach(() => void prepare.mockClear());
afterEach(() => vi.unstubAllGlobals());

const PAGES = ["/", "/login", "/login/email?link=code", "/signup?signups=invite", "/help", "/help/freezing", "/changelog", "/privacy", "/terms", "/r/reddit"];

test.each(PAGES)("a preview renders %s without a database, and stays out of search", async (path) => {
  setUp(true, { PREVIEW: "1" });
  const { context, next, response } = await visit(path, { headers: { Cookie: `${SESSION_COOKIE}=token` } });
  expect(next).toHaveBeenCalledOnce();
  expect(context.locals.session).toBeNull();
  expect(context.locals.preview).toBeDefined();
  expect(response.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
});

test("a preview never runs an action, API call or form", async () => {
  setUp(true, { PREVIEW: "1" });
  for (const path of ["/_actions/auth.requestEmailLink", "/_actions/auth.signInOptions/", "/api/v1/bags", "/api/export", "/login/email", "/login?_action=auth.signIn", "/"]) {
    const { next, response } = await visit(path, { method: "POST" });
    expect(next, path).not.toHaveBeenCalled();
    expect(response.status, path).toBe(403);
    expect(await response.text(), path).toMatch(/This is a preview/);
  }
});

test("signed-in pages go to the demo, and unknown ones get the real 404", async () => {
  setUp(true, { PREVIEW: "1" });
  for (const path of ["/settings", "/bags/1", "/board", "/welcome"]) {
    const { next, response } = await visit(path);
    expect([response.status, response.headers.get("Location")], path).toEqual([302, "/demo"]);
    expect(next).not.toHaveBeenCalled();
  }
  expect((await visit("/nothing-here", {}, "/404")).response.status).toBe(404);
});

test("the address picks what a preview shows, and anything else gets the defaults", async () => {
  const state = (query: string) => previewState(new URLSearchParams(query));
  expect(state("")).toEqual({ signups: "open", paused: false, emailLink: "missing", newAccount: false });
  expect(state("signups=closed").signups).toBe("closed");
  expect(state("signups=paused")).toMatchObject({ signups: "open", paused: true });
  expect(state("link=sign-in&new")).toMatchObject({ emailLink: "sign-in", newAccount: true });
  expect(state("signups=x&link=x")).toEqual(state(""));
  setUp(true, { PREVIEW: "1" });
  expect(await pageMode((await visit("/?signups=invite")).context.request, undefined as never)).toBe("invite");
});

// Each row is one thing going wrong on the live site. All of them have to happen at once to matter.
test.each([
  ["the live site", false, live],
  ["the live site with the preview flag set", false, { ...live, PREVIEW: "1" }],
  ["a preview build deployed to the live site", true, live],
  ["both, since there's still a database", true, { ...live, PREVIEW: "1" }],
])("nothing changes for %s", async (_name, built, vars) => {
  setUp(built, vars);
  for (const path of ["/login?signups=open", "/signup?signups=open", "/login/email?link=code"]) {
    const { context, next } = await visit(path);
    expect(next, path).toHaveBeenCalledOnce();
    expect(context.locals.preview, path).toBeUndefined();
  }
  if (!built) expect((await visit("/login")).response.headers.has("X-Robots-Tag")).toBe(false);
  const { response } = await visit("/settings");
  expect([response.status, response.headers.get("Location")]).toEqual([303, "/login"]);
  expect((await visit("/api/export")).response.status).toBe(401);
  await visit("/", { headers: { Cookie: `${SESSION_COOKIE}=token` } });
  expect(prepare).toHaveBeenCalled();
});

test("only the exact flag, without a database, is a preview", () => {
  expect(isPreview({ PREVIEW: "1" })).toBe(true);
  for (const vars of [{}, { PREVIEW: "0" }, { PREVIEW: "true" }, { PREVIEW: "1", DB: undefined }]) expect(isPreview(vars)).toBe(false);
});

test("the live site's config has no preview flag, and previews get nothing but the flag", () => {
  const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8").replace(/^\s*\/\/.*$/gm, ""));
  expect(config.vars).not.toHaveProperty("PREVIEW");
  expect(config.d1_databases[0].binding).toBe("DB");
  expect(config.previews).toEqual({ vars: { PREVIEW: "1" } });
});

test("only the preview job builds a preview", () => {
  const [others, preview] = readFileSync(".github/workflows/deploy.yml", "utf8").split(/^  preview:$/m);
  expect(others).toContain("  deploy:\n");
  expect(others).not.toContain("PREVIEW");
  expect(preview).toContain('PREVIEW_PR="$PR"');
  expect(preview).not.toMatch(/^  \w+:$/m);
});
