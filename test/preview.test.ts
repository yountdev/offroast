import { existsSync, readFileSync } from "node:fs";
import { createContext } from "astro/middleware";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { parse } from "yaml";
import { definitions } from "../src/actions/definitions";
import { OWNER_ID, pageMode } from "../src/lib/auth/users";
import { SESSION_COOKIE } from "../src/lib/auth/sessions";
import { isPreview, MEMBER_COOKIE, previewState } from "../src/lib/preview";
import { MAX_COPIES } from "../src/lib/preview-app";
import { onRequest } from "../src/middleware";
import { appConfig } from "./helpers/config";

const { env, withEnv } = vi.hoisted(() => ({
  env: {} as Record<string, unknown>,
  withEnv: vi.fn((_env: Record<string, unknown>, run: () => unknown) => run()),
}));
vi.mock("astro:actions", () => ({ getActionContext: () => ({}) }));
vi.mock("astro:middleware", () => import("astro/middleware"));
vi.mock("cloudflare:workers", () => ({ env, withEnv, waitUntil: vi.fn() }));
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

async function visit(
  path: string,
  init?: RequestInit,
  routePattern = "",
  render = async () => new Response("Rendered"),
) {
  const context = createContext({
    request: new Request(new URL(path, "https://pr-7.beta.example"), init),
    defaultLocale: "",
  });
  Object.defineProperty(context, "routePattern", { value: routePattern });
  const next = vi.fn(render);
  const response = (await onRequest(context, next)) as Response;
  return { context, next, response };
}

const ANA = "00000000-0000-4000-8000-00000000000a";
const BEN = "00000000-0000-4000-8000-00000000000b";
const RANDOM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const asMember = (init: RequestInit = {}, visitor = ANA) => ({
  ...init,
  headers: { Cookie: `${MEMBER_COOKIE}=${visitor}` },
});

beforeEach(() => {
  prepare.mockClear();
  withEnv.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

const PAGES = [
  "/",
  "/login",
  "/login/email?link=code",
  "/signup?signups=invite",
  "/signup/email?link=error",
  "/help",
  "/help/freezing",
  "/changelog",
  "/privacy",
  "/terms",
  "/r/reddit",
];

test.each(PAGES)("a preview renders %s without a database, and stays out of search", async (path) => {
  setUp(true, { PREVIEW: "1" });
  const { context, next, response } = await visit(path, { headers: { Cookie: `${SESSION_COOKIE}=token` } });
  expect(next).toHaveBeenCalledOnce();
  expect(next).toHaveBeenCalledWith();
  expect(context.locals.session).toBeNull();
  expect(context.locals.preview).toBeDefined();
  expect(response.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
});

test("a preview never runs an action, API call or form", async () => {
  setUp(true, { PREVIEW: "1" });
  for (const path of [
    "/_actions/auth.requestEmailLink",
    "/_actions/auth.signInOptions/",
    "/api/v1/bags",
    "/api/export",
    "/login/email",
    "/login?_action=auth.signIn",
    "/",
  ]) {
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
    if (path === "/?member") {
      expect(next).toHaveBeenCalledWith(new URL("https://pr-7.beta.example/queue?member"));
    } else {
      expect(next, path).toHaveBeenCalledWith();
    }
    expect(context.locals.session, path).toMatchObject({ userId: OWNER_ID, timeZone: "America/New_York" });
    expect(context.cookies.get(MEMBER_COOKIE)?.value, path).toMatch(RANDOM_ID);
    expect(response.headers.get("X-Robots-Tag"), path).toBe("noindex, nofollow");
  }
  const { next: filteredNext } = await visit("/?view=frozen", asMember());
  expect(filteredNext).toHaveBeenCalledWith(new URL("https://pr-7.beta.example/queue?view=frozen"));
  const { next: queueNext } = await visit("/queue", asMember(), "/queue");
  expect(queueNext).toHaveBeenCalledOnce();
  expect(queueNext).toHaveBeenCalledWith(new URL("https://pr-7.beta.example/404"));
  const { DB } = withEnv.mock.lastCall![0] as { DB: D1Database };
  expect(
    await DB.prepare("SELECT COUNT(*) AS n FROM bags WHERE user_id = ?").bind(OWNER_ID).first<number>("n"),
  ).toBeGreaterThan(50);
  expect(env).not.toHaveProperty("DB");
  const { next: missingNext } = await visit("/nothing-here", {}, "/404");
  expect(missingNext).toHaveBeenCalledOnce();
  expect(missingNext).toHaveBeenCalledWith();
});

test("the sample member can change bags and settings, but not sign-in, email or the account", async () => {
  setUp(true, { PREVIEW: "1" });
  const post = (path: string) => visit(path, asMember({ method: "POST" }));
  for (const name of ["bags.create", "options.merge", "settings.update", "pricing.getOrder", "account.setTimeZone"])
    expect((await post(`/_actions/${name}`)).next, name).toHaveBeenCalledOnce();
  const blocked = [
    "/_actions/auth.requestEmailLink",
    "/_actions/auth.signInOptions",
    "/_actions/account.delete",
    "/_actions/account.requestEmailChange",
    "/_actions/bags.create/x",
    "/api/bags/1/image",
    "/api/v1/bags",
    "/login/email",
    "/settings/account?_action=account.delete",
  ];
  for (const path of blocked) {
    const { next, response } = await post(path);
    expect([next.mock.calls.length, response.status], path).toEqual([0, 403]);
  }
  // Without the cookie, nothing but pages.
  expect((await visit("/_actions/bags.create", { method: "POST" })).response.status).toBe(403);
  expect((await visit("/api/export")).response.status).toBe(403);
});

/** Groups that touch sign-in, email or the account. The test above checks which of their actions work. */
const LEFT_OFF = ["account", "auth"];

test("every group of actions works for the sample member, or is left off on purpose", async () => {
  setUp(true, { PREVIEW: "1" });
  const source = readFileSync("src/actions/index.ts", "utf8").split("export const server = {")[1]!;
  const groups = [...source.matchAll(/^ {2}(\w+)[,:]/gm)].map(([, name]) => name!);
  expect(groups.filter((name) => !LEFT_OFF.includes(name)).sort()).toEqual(Object.keys(definitions).sort());
  for (const [group, actions] of Object.entries(definitions)) {
    for (const name of Object.keys(actions)) {
      expect(
        (await visit(`/_actions/${group}.${name}`, asMember({ method: "POST" }))).next,
        `${group}.${name}`,
      ).toHaveBeenCalledOnce();
    }
  }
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
  for (const cookie of ["shared", "1", `${ANA}x`]) {
    const { context } = await visit("/settings", asMember({}, cookie));
    expect(context.cookies.get(MEMBER_COOKIE)?.value, cookie).toMatch(RANDOM_ID);
  }
});

test("every first visit gets a different ID", async () => {
  setUp(true, { PREVIEW: "1" });
  const ids = await Promise.all(
    [1, 2, 3].map(async () => (await visit("/settings")).context.cookies.get(MEMBER_COOKIE)?.value),
  );
  expect(new Set(ids).size).toBe(3);
});

const visitor = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("only so many copies are kept, and the one unused longest is closed", async () => {
  setUp(true, { PREVIEW: "1" });
  const rename = async (db: D1Database) => db.prepare("UPDATE bags SET name = 'Kept' WHERE id = 1").run();
  await rename(await bagsOf(visitor(0)));
  const second = await bagsOf(visitor(1));
  await rename(second);
  for (let n = 2; n < MAX_COPIES; n++) await bagsOf(visitor(n));
  // Used again, so the second visitor's copy is now the oldest.
  await bagsOf(visitor(0));
  await bagsOf(visitor(MAX_COPIES));
  expect(await nameOf(await bagsOf(visitor(0)))).toBe("Kept");
  // Closing it is what frees the memory.
  await expect(nameOf(second)).rejects.toThrow();
  expect(await nameOf(await bagsOf(visitor(1)))).not.toBe("Kept");
});

/** A page that's still streaming, and reads the bags once `finish` is called. */
function slowVisit(n: number) {
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => (finish = resolve));
  let started!: () => void;
  const reading = new Promise<void>((resolve) => (started = resolve));
  const done = visit("/", asMember({}, visitor(n)), "", async () => {
    const { DB } = withEnv.mock.lastCall![0] as { DB: D1Database };
    started();
    return new Response(
      new ReadableStream({
        async start(body) {
          await finished;
          body.enqueue(new TextEncoder().encode(`Bag: ${await nameOf(DB)}`));
          body.close();
        },
      }),
    );
  });
  return { reading, finish, done };
}

test("a copy isn't dropped while a page is still reading it, however many visitors arrive", async () => {
  setUp(true, { PREVIEW: "1" });
  const slow = slowVisit(100);
  await slow.reading;
  for (let n = 0; n < MAX_COPIES * 2; n++)
    expect((await visit("/", asMember({}, visitor(n)))).response.status).toBe(200);
  slow.finish();
  expect(await (await slow.done).response.text()).toMatch(/^Bag: .+/);
});

test("when every copy is in use, a new visitor is asked to wait", async () => {
  setUp(true, { PREVIEW: "1" });
  const slow = Array.from({ length: MAX_COPIES }, (_, n) => slowVisit(n));
  await Promise.all(slow.map((page) => page.reading));
  const { next, response } = await visit("/", asMember({}, visitor(100)));
  expect([response.status, next.mock.calls.length]).toEqual([503, 0]);
  expect(await response.text()).toContain("This preview is busy");

  slow.forEach((page) => {
    page.finish();
  });
  for (const page of slow) expect((await page.done).response.status).toBe(200);
  expect((await visit("/", asMember({}, visitor(100)))).response.status).toBe(200);
});

test("requests that never finish don't hold their copies forever", async () => {
  setUp(true, { PREVIEW: "1" });
  const stuck = Array.from({ length: MAX_COPIES }, (_, n) => slowVisit(n));
  await Promise.all(stuck.map((page) => page.reading));
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31_000);
  try {
    expect((await visit("/", asMember({}, visitor(100)))).response.status).toBe(200);
  } finally {
    now.mockRestore();
    stuck.slice(1).forEach((page) => {
      page.finish();
    });
    await Promise.all(stuck.slice(1).map((page) => page.done));
  }
});

test("a copy can only grow so far", async () => {
  setUp(true, { PREVIEW: "1" });
  const db = await bagsOf(ANA);
  await expect(db.prepare("UPDATE bags SET name = ? WHERE id = 1").bind("x".repeat(4_000_000)).run()).rejects.toThrow(
    /full/,
  );
});

test("plain pages in a preview say so", async () => {
  setUp(true, { PREVIEW: "1" });
  // The note is written once, as the app starts.
  vi.resetModules();
  const { onRequest: start } = await import("../src/middleware");
  const text = async (path: string, method: string, routePattern = "") => {
    const context = createContext({
      request: new Request(new URL(path, "https://pr-7.beta.example"), { method }),
      defaultLocale: "",
    });
    Object.defineProperty(context, "routePattern", { value: routePattern });
    return ((await start(context, async () => new Response())) as Response).text();
  };
  const note = "Preview of PR #7, not the live site";
  const form = await text("/login", "POST");
  expect(form).toContain("<h1>This is a preview</h1>");
  expect(form).toContain(note);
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
  expect(state("link=error")).toMatchObject({ emailLink: "error", newAccount: false });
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
  for (const vars of [
    {},
    { PREVIEW: "0" },
    { PREVIEW: "true" },
    { PREVIEW: "1", DB: undefined },
    { PREVIEW: "1", BACKUPS: {} },
    { PREVIEW: "1", EMAIL: {} },
  ])
    expect(isPreview(vars)).toBe(false);
});

test("the live site's config has no preview flag, and previews get nothing but the flag", () => {
  expect(appConfig().env).not.toHaveProperty("PREVIEW");
  expect(appConfig().env.DB?.type).toBe("d1");
  expect(appConfig(true).env).toEqual({ PREVIEW: { type: "text", value: "1" }, ASSETS: { type: "assets" } });
  expect(appConfig(true).triggers).toEqual([]);
  expect(appConfig().triggers.map((trigger) => trigger.schedule)).toEqual(["0 * * * *", "0 8 * * *"]);
});

test("the verify job inspects the live build", () => {
  expect(readFileSync(".github/workflows/ci.yml", "utf8")).toMatch(
    /- run: npm run build\n +- run: node scripts\/check-live-build\.mjs\n/,
  );
});

test("only the preview workflow deploys a preview and deploy/cleanup never set PREVIEW", () => {
  const workflow = (name: string) => readFileSync(`.github/workflows/${name}.yml`, "utf8");
  expect(existsSync(".github/workflows/preview-cleanup.yml")).toBe(false);
  expect(workflow("deploy")).not.toContain("PREVIEW");
  expect(workflow("ci")).not.toContain("previews deploy");
  expect(workflow("preview")).toContain('PREVIEW_PR="$PR"');
  expect(workflow("deploy")).not.toContain("pull_request");
});

test("preview deploy and cleanup share one workflow, concurrency group, and mutually exclusive triggers", () => {
  expect(existsSync(".github/workflows/preview-cleanup.yml")).toBe(false);

  const workflow = parse(readFileSync(".github/workflows/preview.yml", "utf8")) as {
    on: { pull_request: { types: string[] } };
    permissions: Record<string, string>;
    concurrency?: unknown;
    jobs: Record<
      string,
      {
        if?: string;
        concurrency?: { group?: string; "cancel-in-progress"?: boolean };
        permissions?: Record<string, string>;
      }
    >;
  };

  expect(workflow.on.pull_request.types).toEqual([
    "opened",
    "synchronize",
    "reopened",
    "labeled",
    "closed",
    "unlabeled",
  ]);
  expect(workflow.permissions).toEqual({ contents: "read" });
  expect(workflow.concurrency).toBeUndefined();
  expect(Object.keys(workflow.jobs)).toEqual(["preview", "remove-preview"]);

  const expectedConcurrency = {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub Actions syntax
    group: "preview-pr-${{ github.event.pull_request.number }}",
    "cancel-in-progress": true,
  };

  for (const job of Object.values(workflow.jobs)) {
    expect(job.concurrency).toEqual(expectedConcurrency);
    expect(job.permissions).toEqual({ contents: "read", "pull-requests": "write" });
    expect(job.if).toContain("'preview'");
    expect(job.if).toContain("github.event.pull_request.head.repo.full_name == github.repository");
    expect(job.if).toContain("github.event.pull_request.user.login != 'dependabot[bot]'");
  }

  const evaluateIf = (
    expr: string,
    ctx: { action: string; labels: string[]; label?: string; sameRepo?: boolean; login?: string },
  ): boolean => {
    const js = expr
      .replaceAll("contains(github.event.pull_request.labels.*.name, 'preview')", 'labels.includes("preview")')
      .replaceAll("github.event.pull_request.head.repo.full_name == github.repository", "sameRepo")
      .replaceAll("github.event.pull_request.user.login != 'dependabot[bot]'", 'login !== "dependabot[bot]"')
      .replaceAll("github.event.action", "action")
      .replaceAll("github.event.label.name", "label");
    return Boolean(
      new Function("action", "labels", "label", "sameRepo", "login", `return (${js});`)(
        ctx.action,
        ctx.labels,
        ctx.label ?? "",
        ctx.sameRepo ?? true,
        ctx.login ?? "yountdev",
      ),
    );
  };

  const previewIf = workflow.jobs.preview.if ?? "";
  const removeIf = workflow.jobs["remove-preview"].if ?? "";

  const cases: Array<{
    action: string;
    labels: string[];
    label?: string;
    sameRepo?: boolean;
    login?: string;
    expected: [boolean, boolean];
  }> = [
    { action: "opened", labels: ["preview"], expected: [true, false] },
    { action: "opened", labels: [], expected: [false, false] },
    { action: "synchronize", labels: ["preview"], expected: [true, false] },
    { action: "reopened", labels: ["preview"], expected: [true, false] },
    { action: "labeled", labels: ["preview"], label: "preview", expected: [true, false] },
    { action: "labeled", labels: ["preview", "no-changelog"], label: "no-changelog", expected: [false, false] },
    { action: "closed", labels: ["preview"], expected: [false, true] },
    { action: "closed", labels: [], expected: [false, false] },
    { action: "unlabeled", labels: [], label: "preview", expected: [false, true] },
    { action: "unlabeled", labels: ["preview"], label: "no-changelog", expected: [false, false] },
    { action: "opened", labels: ["preview"], sameRepo: false, expected: [false, false] },
    { action: "closed", labels: ["preview"], login: "dependabot[bot]", expected: [false, false] },
  ];

  for (const c of cases) {
    const previewRuns = evaluateIf(previewIf, c);
    const removeRuns = evaluateIf(removeIf, c);
    expect([previewRuns, removeRuns], JSON.stringify(c)).toEqual(c.expected);
    expect(previewRuns && removeRuns, JSON.stringify(c)).toBe(false);
  }
});
