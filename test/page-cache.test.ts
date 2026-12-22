import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { SESSION_COOKIE } from "../src/lib/auth/sessions";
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
  await always("/?view=frozen");
  for (const path of ["/login", "/signup", "/all", "/settings/account", "/api/export"]) await always(path);
  await always("/help/nope", { page: () => new Response(null, { status: 404 }) });
  await always("/help", { page: () => new Response("x", { headers: { "Set-Cookie": "a=b" } }) });
  expect(store.size).toBe(0);
});

test("referral links share the homepage's copy", async () => {
  await visits("/");
  expect((await visits("/r/reddit")).renders).toBe(0);
  expect(store.size).toBe(1);
});

test("the homepage follows the sign-up mode, and still renders when the database is down", async () => {
  await visits("/");
  mode = "invite";
  expect((await visits("/")).renders).toBe(1);
  expect(store.size).toBe(2);
  mode = "down";
  expect((await visits("/")).renders).toBe(2);
});
