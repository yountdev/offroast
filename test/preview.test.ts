import { readFileSync } from "node:fs";
import { createContext } from "astro/middleware";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { OWNER_ID, pageMode } from "../src/lib/auth/users";
import { SESSION_COOKIE } from "../src/lib/auth/sessions";
import { isPreview, MEMBER_COOKIE, previewState, previewVisitor } from "../src/lib/preview";
import { MAX_COPIES } from "../src/lib/preview-app";
import { onRequest } from "../src/middleware";

const { env, withEnv } = vi.hoisted(() => ({
  env: {} as Record<string, unknown>,
  withEnv: vi.fn((_env: Record<string, unknown>, run: () => unknown) => run()),
}));
vi.mock("astro:actions", () => ({ getActionContext: () => ({}) }));
vi.mock("astro:middleware", () => import("astro/middleware"));
vi.mock("cloudflare:workers", () => ({ env, withEnv }));
vi.mock("sql.js/dist/sql-wasm-browser.wasm", async () => {
  const { readFile } = await import("node:fs/promises");
  return { default: await WebAssembly.compile(await readFile("node_modules/sql.js/dist/sql-wasm-browser.wasm")) };
});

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

const ANA = "00000000-0000-4000-8000-00000000000a";
const BEN = "00000000-0000-4000-8000-00000000000b";
const asMember = (init: RequestInit = {}, visitor = ANA) => ({ ...init, headers: { Cookie: `${MEMBER_COOKIE}=${visitor}` } });

beforeEach(() => {
  prepare.mockClear();
  withEnv.mockClear();
});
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

test("any link into the app opens it as the sample member, on sample data", async () => {
  setUp(true, { PREVIEW: "1" });
  for (const path of ["/?member", "/settings", "/settings/account", "/bags/1", "/board"]) {
    const { context, next, response } = await visit(path);
    expect(next, path).toHaveBeenCalledOnce();
    expect(context.locals.session, path).toMatchObject({ userId: OWNER_ID, timeZone: "America/New_York" });
    expect(previewVisitor(context.cookies.get(MEMBER_COOKIE)?.value), path).not.toBeNull();
    expect(response.headers.get("X-Robots-Tag"), path).toBe("noindex, nofollow");
  }
  const { DB } = withEnv.mock.lastCall![0] as { DB: D1Database };
  expect(await DB.prepare("SELECT COUNT(*) AS n FROM bags WHERE user_id = ?").bind(OWNER_ID).first<number>("n")).toBeGreaterThan(50);
  expect(env).not.toHaveProperty("DB");
  expect((await visit("/nothing-here", {}, "/404")).response.status).toBe(404);
});

test("the sample member can change bags and settings, but not sign-in, email or the account", async () => {
  setUp(true, { PREVIEW: "1" });
  const post = (path: string) => visit(path, asMember({ method: "POST" }));
  for (const name of ["bags.create", "options.merge", "settings.update", "pricing.getOrder", "account.setTimeZone"]) expect((await post(`/_actions/${name}`)).next, name).toHaveBeenCalledOnce();
  const blocked = ["/_actions/auth.requestEmailLink", "/_actions/auth.signInOptions", "/_actions/account.delete", "/_actions/account.requestEmailChange", "/_actions/bags.create/x", "/api/bags/1/image", "/api/v1/bags", "/login/email", "/settings/account?_action=account.delete"];
  for (const path of blocked) {
    const { next, response } = await post(path);
    expect([next.mock.calls.length, response.status], path).toEqual([0, 403]);
  }
  // Without the cookie, nothing but pages.
  expect((await visit("/_actions/bags.create", { method: "POST" })).response.status).toBe(403);
  expect((await visit("/api/export")).response.status).toBe(403);
});

async function bagsOf(visitor: string) {
  await visit("/", asMember({}, visitor));
  return (withEnv.mock.lastCall![0] as { DB: D1Database }).DB;
}
const nameOf = (db: D1Database) => db.prepare("SELECT name FROM bags WHERE id = 1").first<string>("name");

test("each visitor has their own copy of the bags", async () => {
  setUp(true, { PREVIEW: "1" });
  const original = await nameOf(await bagsOf(BEN));
  await (await bagsOf(ANA)).prepare("UPDATE bags SET name = 'From Ana' WHERE id = 1").run();
  expect(await nameOf(await bagsOf(ANA))).toBe("From Ana");
  expect(await nameOf(await bagsOf(BEN))).toBe(original);

  // A made-up cookie doesn't choose a copy, so it can't be used to share one.
  const { context } = await visit("/settings", asMember({}, "shared"));
  expect(previewVisitor(context.cookies.get(MEMBER_COOKIE)?.value)).not.toBeNull();
});

test("only so many copies are kept, and the one unused longest goes first", async () => {
  setUp(true, { PREVIEW: "1" });
  const visitor = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const rename = async (n: number) => (await bagsOf(visitor(n))).prepare("UPDATE bags SET name = 'Kept' WHERE id = 1").run();
  await rename(0);
  await rename(1);
  for (let n = 2; n < MAX_COPIES; n++) await bagsOf(visitor(n));
  // Used again, so the second visitor's copy is now the oldest.
  await bagsOf(visitor(0));
  await bagsOf(visitor(MAX_COPIES));
  expect(await nameOf(await bagsOf(visitor(0)))).toBe("Kept");
  expect(await nameOf(await bagsOf(visitor(1)))).not.toBe("Kept");
});

test("a copy can only grow so far", async () => {
  setUp(true, { PREVIEW: "1" });
  const db = await bagsOf(ANA);
  await expect(db.prepare("UPDATE bags SET name = ? WHERE id = 1").bind("x".repeat(4_000_000)).run()).rejects.toThrow(/full/);
});

test("signing out leaves the app, and the homepage can still be seen without doing that", async () => {
  setUp(true, { PREVIEW: "1" });
  const { context, response } = await visit("/settings/account?_action=auth.signOut", asMember({ method: "POST" }));
  expect([response.status, response.headers.get("Location")]).toEqual([303, "/login"]);
  expect(context.cookies.has(MEMBER_COOKIE)).toBe(false);
  expect((await visit("/", asMember())).context.locals.session).not.toBeNull();
  expect((await visit("/?signups=open", asMember())).context.locals.session).toBeNull();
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
  for (const path of ["/login?signups=open", "/signup?signups=open", "/login/email?link=code", "/login?member"]) {
    const { context, next } = await visit(path, asMember());
    expect(next, path).toHaveBeenCalledOnce();
    expect(context.locals.preview, path).toBeUndefined();
  }
  if (!built) expect((await visit("/login")).response.headers.has("X-Robots-Tag")).toBe(false);
  const { response } = await visit("/settings?member", asMember());
  expect([response.status, response.headers.get("Location")]).toEqual([303, "/login"]);
  expect((await visit("/api/export", asMember())).response.status).toBe(401);
  expect(withEnv).not.toHaveBeenCalled();
  await visit("/", { headers: { Cookie: `${SESSION_COOKIE}=token` } });
  expect(prepare).toHaveBeenCalled();
});

test("the flag does nothing in a normal build, even without a database", async () => {
  setUp(false, { PREVIEW: "1" });
  for (const path of ["/login?signups=open", "/settings?member", "/"]) {
    const { context, response } = await visit(path, asMember());
    expect(context.locals.preview, path).toBeUndefined();
    expect(context.locals.session, path).toBeNull();
    expect(response.headers.has("X-Robots-Tag"), path).toBe(false);
  }
  expect(withEnv).not.toHaveBeenCalled();
});

test("only the exact flag, without a database, is a preview", () => {
  expect(isPreview({ PREVIEW: "1" })).toBe(true);
  for (const vars of [{}, { PREVIEW: "0" }, { PREVIEW: "true" }, { PREVIEW: "1", DB: undefined }, { PREVIEW: "1", BACKUPS: {} }, { PREVIEW: "1", EMAIL: {} }]) expect(isPreview(vars)).toBe(false);
});

test("the live site's config has no preview flag, and previews get nothing but the flag", () => {
  const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8").replace(/^\s*\/\/.*$/gm, ""));
  expect(config.vars).not.toHaveProperty("PREVIEW");
  expect(config.d1_databases[0].binding).toBe("DB");
  expect(config.previews).toEqual({ vars: { PREVIEW: "1" } });
});

test("the check job inspects the live build", () => {
  expect(readFileSync(".github/workflows/deploy.yml", "utf8")).toMatch(/- run: npm run build\n +- run: node scripts\/check-live-build\.mjs\n\n  deploy:/);
});

test("only the preview job builds a preview", () => {
  const [others, preview] = readFileSync(".github/workflows/deploy.yml", "utf8").split(/^  preview:$/m);
  expect(others).toContain("  deploy:\n");
  expect(others).not.toContain("PREVIEW");
  expect(preview).toContain('PREVIEW_PR="$PR"');
  expect(preview).not.toMatch(/^  \w+:$/m);
});
