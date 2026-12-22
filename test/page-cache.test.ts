import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SESSION_COOKIE } from "../src/lib/auth/sessions";
import { pageMode } from "../src/lib/auth/users";
import { withPageCache } from "../src/lib/page-cache";

const store = new Map<string, Response>();
let mode: string | null = "closed";
const db = { prepare: () => ({ first: async () => { if (mode === "down") throw new Error("down"); return mode; } }) };
const env = (extra = {}) => ({ DB: db, ...extra }) as unknown as Env;

beforeEach(() => {
  store.clear();
  mode = "closed";
  vi.stubGlobal("caches", { default: { match: async (r: Request) => store.get(r.url)?.clone(), put: async (r: Request, res: Response) => void store.set(r.url, res) } });
});
afterEach(() => vi.unstubAllGlobals());

async function visits(path: string, { init, page = () => new Response("page", { headers: { "Cache-Control": "private, no-store", "X-Frame-Options": "DENY" } }), extra }: { init?: RequestInit; page?: () => Response; extra?: object } = {}) {
  const render = vi.fn(async () => page());
  const waits: Promise<unknown>[] = [];
  let last!: Response;
  for (let i = 0; i < 2; i++) {
    last = await withPageCache(new Request(`https://a.example${path}`, init), env(extra), { waitUntil: (p) => void waits.push(p) }, render);
    await Promise.all(waits);
  }
  return { renders: render.mock.calls.length, last };
}

test.each(["/", "/help", "/help/freezing", "/changelog", "/privacy", "/terms"])("%s renders once for signed-out visitors and keeps its headers", async (path) => {
  const { renders, last } = await visits(path);
  expect(renders).toBe(1);
  expect(await last.text()).toBe("page");
  expect(last.headers.get("Cache-Control")).toBe("private, no-store");
  expect(last.headers.get("X-Frame-Options")).toBe("DENY");
});

test("signed-in, private and unusual requests always render", async () => {
  const always = async (path: string, options?: Parameters<typeof visits>[1]) => expect((await visits(path, options)).renders, path).toBe(2);
  await always("/", { init: { headers: { Cookie: `a=b; ${SESSION_COOKIE}=token` } } });
  await always("/", { extra: { DEV_BYPASS_AUTH: "1" } });
  await always("/", { init: { method: "POST" } });
  await always("/?ref=reddit");
  for (const path of ["/login", "/signup", "/all", "/settings/account", "/api/export"]) await always(path);
  await always("/help/nope", { page: () => new Response(null, { status: 404 }) });
  await always("/help", { page: () => new Response("x", { headers: { "Set-Cookie": "a=b" } }) });
  expect(store.size).toBe(0);
});

test.each(["/?x=1", "/?view=frozen", "/?ref=a%20b", "/help?x=1", "/help/freezing?a=1&b=2", "/changelog?", "/r/reddit?x=1"])("%s uses the saved copy", async (path) => {
  await visits(path.split("?")[0]);
  expect((await visits(path)).renders).toBe(0);
  expect(store.size).toBe(1);
});

test("HEAD uses the saved copy without a body, and never saves one", async () => {
  expect((await visits("/help", { init: { method: "HEAD" } })).renders).toBe(2);
  expect(store.size).toBe(0);
  await visits("/help");
  const { renders, last } = await visits("/help", { init: { method: "HEAD" } });
  expect(renders).toBe(0);
  expect(await last.text()).toBe("");
  expect(last.headers.get("X-Frame-Options")).toBe("DENY");
});

test("referral links share the homepage's copy", async () => {
  await visits("/");
  expect((await visits("/r/reddit")).renders).toBe(0);
  expect(store.size).toBe(1);
});

test.each(["/", "/help"])("%s follows the sign-up mode", async (path) => {
  await visits(path);
  mode = "open";
  expect((await visits(path)).renders).toBe(1);
  expect(store.size).toBe(2);
});

test("when the database is down, pages use the closed copy and never save one", async () => {
  mode = "down";
  expect((await visits("/help")).renders).toBe(2);
  expect(store.size).toBe(0);
  mode = "closed";
  await visits("/help");
  mode = "down";
  expect((await visits("/help")).renders).toBe(0);
});

test("a page renders with the mode its copy is saved under, even if the mode changes or the database fails meanwhile", async () => {
  mode = "open";
  const request = new Request("https://a.example/help");
  const waits: Promise<unknown>[] = [];
  const render = async () => {
    mode = "down";
    return new Response(await pageMode(request, env().DB));
  };
  await withPageCache(request, env(), { waitUntil: (p) => void waits.push(p) }, render);
  await Promise.all(waits);
  const [[key, saved]] = [...store];
  expect(key).toContain("-open");
  expect(await saved.text()).toBe("open");
});
