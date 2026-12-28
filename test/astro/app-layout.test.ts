import svelteRenderer from "@astrojs/svelte/server.js";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { passkeyRenameCodeFromId } from "../../src/lib/auth/passkeys";

interface MockState {
  readOnly: boolean;
  settings: { key: string; value: string }[];
  firstRoast: string | null;
  webauthnUserId: Uint8Array | null;
  failPasskey: boolean;
}

const state: MockState = {
  readOnly: false,
  settings: [],
  firstRoast: null,
  webauthnUserId: null,
  failPasskey: false,
};

let batchCalls = 0;
let unbatchedCalls = 0;

interface FakeStatement {
  sql: string;
  params: unknown[];
  bind: (...params: unknown[]) => FakeStatement;
  first: () => Promise<unknown>;
  all: () => Promise<unknown>;
  run: () => Promise<unknown>;
}

const db = {
  prepare(sql: string): FakeStatement {
    const stmt: FakeStatement = {
      sql,
      params: [],
      bind(...params: unknown[]) {
        stmt.params = params;
        return stmt;
      },
      async first() {
        unbatchedCalls++;
        return null;
      },
      async all() {
        unbatchedCalls++;
        return { results: [] };
      },
      async run() {
        unbatchedCalls++;
        return { results: [] };
      },
    };
    return stmt;
  },
  async batch(stmts: FakeStatement[]) {
    batchCalls++;
    if (state.failPasskey && stmts.some((s) => s.sql.includes("FROM passkeys"))) {
      throw new Error("D1_ERROR");
    }
    return stmts.map((s) => {
      if (s.sql.includes("service_mode")) {
        return { results: state.readOnly ? [{ value: "read_only" }] : [] };
      }
      if (s.sql.includes("FROM settings")) {
        return { results: state.settings };
      }
      if (s.sql.includes("MIN(roast_date)")) {
        return { results: [{ first: state.firstRoast }] };
      }
      if (s.sql.includes("FROM passkeys")) {
        return { results: state.webauthnUserId ? [{ webauthn_user_id: state.webauthnUserId }] : [] };
      }
      return { results: [] };
    });
  },
};

vi.mock("cloudflare:workers", () => ({ env: { DB: db } }));

beforeEach(() => {
  state.readOnly = false;
  state.settings = [];
  state.firstRoast = null;
  state.webauthnUserId = null;
  state.failPasskey = false;
  batchCalls = 0;
  unbatchedCalls = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

async function renderApp(createdAt: string, props: Record<string, unknown> = {}, request?: Request) {
  // A plain path, since tsc can't resolve .astro files.
  const path = "../../src/layouts/App.astro";
  const { default: App } = await import(/* @vite-ignore */ path);
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/svelte", renderer: svelteRenderer });
  return container.renderToString(App, {
    props,
    request,
    locals: { session: { userId: 1, timeZone: "UTC", createdAt } } as never,
  });
}

async function mainTag(createdAt: string, props: Record<string, unknown> = {}) {
  const html = await renderApp(createdAt, props);
  return /<main id="main-content"[^>]*>/.exec(html)![0];
}

test("every signed-in page says when its session signed in, and if a passkey needs renaming", async () => {
  const ownerId = new TextEncoder().encode("owner");
  const expectedCode = await passkeyRenameCodeFromId(ownerId);
  for (const [createdAt, id, code] of [
    ["2026-12-23T10:00:00.000Z", ownerId, expectedCode],
    ["2026-12-23T11:00:00.000Z", null, null],
  ] as const) {
    state.webauthnUserId = id;
    const main = await mainTag(createdAt);
    expect(main).toContain(`data-signed-in="${createdAt}"`);
    expect(/data-passkey-rename="(.*?)"/.exec(main)?.[1] ?? null).toBe(code);
  }
});

test("every signed-in page exposes keyboard_shortcuts_enabled on main", async () => {
  state.settings = [{ key: "keyboard_shortcuts_enabled", value: "0" }];
  expect(await mainTag("2026-12-23T10:00:00.000Z")).toContain('data-keyboard-shortcuts="0"');
  state.settings = [{ key: "keyboard_shortcuts_enabled", value: "1" }];
  expect(await mainTag("2026-12-23T10:00:00.000Z")).toContain('data-keyboard-shortcuts="1"');
});

test("a page still loads when checking for old passkeys fails", async () => {
  state.failPasskey = true;
  const main = await mainTag("2026-12-23T10:00:00.000Z");
  expect(main).toContain("data-signed-in");
  expect(main).not.toContain("data-passkey-rename");
});

test("App.astro executes at most 1 db.batch round trip during both Rewind season and off-season", async () => {
  state.firstRoast = "2026-01-15";

  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
  batchCalls = 0;
  unbatchedCalls = 0;
  const inSeasonHtml = await renderApp("2026-12-20T10:00:00.000Z");
  expect(batchCalls).toBe(1);
  expect(unbatchedCalls).toBe(0);
  expect(inSeasonHtml).toContain("/rewind");

  vi.setSystemTime(new Date("2026-06-15T12:00:00Z"));
  batchCalls = 0;
  unbatchedCalls = 0;
  const offSeasonHtml = await renderApp("2026-06-15T10:00:00.000Z");
  expect(batchCalls).toBe(1);
  expect(unbatchedCalls).toBe(0);
  expect(offSeasonHtml).not.toContain("/rewind");
});

test("App.astro uses originPathname so Queue stays active when / is internally rewritten to /queue", async () => {
  const rewritten = new Request("https://offroast.example/queue?view=frozen");
  Reflect.set(rewritten, Symbol.for("astro.originPathname"), encodeURIComponent("/"));
  const html = await renderApp("2026-12-23T10:00:00.000Z", { title: "Queue" }, rewritten);
  const queueLinks = html.match(/<a[^>]+href="\/"[^>]*>/g) ?? [];
  const activeQueueLinks = queueLinks.filter((tag) => tag.includes('aria-current="page"'));
  expect(activeQueueLinks.length).toBeGreaterThanOrEqual(2);
});

test("App.astro hides TabBar, removes excess mobile main padding, and renders Back link on /add", async () => {
  const addReq = new Request("https://offroast.example/add");
  const addHtml = await renderApp("2026-12-23T10:00:00.000Z", { title: "Add bag", back: true }, addReq);
  expect(addHtml).not.toContain("data-tabbar");
  expect(addHtml).toContain("data-back");
  const addMain = /<main id="main-content"[^>]*>/.exec(addHtml)![0];
  expect(addMain).toContain("pb-0");
  expect(addMain).not.toContain("pb-[calc(6rem+env(safe-area-inset-bottom))]");

  const queueReq = new Request("https://offroast.example/");
  const queueHtml = await renderApp("2026-12-23T10:00:00.000Z", { title: "Queue" }, queueReq);
  expect(queueHtml).toContain("data-tabbar");
  expect(queueHtml).not.toContain("data-back");
  const queueMain = /<main id="main-content"[^>]*>/.exec(queueHtml)![0];
  expect(queueMain).toContain("pb-[calc(6rem+env(safe-area-inset-bottom))]");
});

test("App.astro activates Board in TabBar on /board and header Settings on /settings/*", async () => {
  const boardHtml = await renderApp(
    "2026-12-23T10:00:00.000Z",
    { title: "Board" },
    new Request("https://offroast.example/board"),
  );
  const tabBarMatch = /<nav[^>]+data-tabbar[^>]*>([\s\S]*?)<\/nav>/.exec(boardHtml);
  expect(tabBarMatch).not.toBeNull();
  expect(tabBarMatch![1]).toMatch(/<a[^>]+href="\/board"[^>]+aria-current="page"[^>]*>/);
  expect(tabBarMatch![1]).not.toContain("/settings");

  const settingsHtml = await renderApp(
    "2026-12-23T10:00:00.000Z",
    { title: "Settings" },
    new Request("https://offroast.example/settings/account"),
  );
  expect(settingsHtml).toMatch(/<a[^>]+data-settings-link[^>]+aria-label="Settings"[^>]+aria-current="page"[^>]*>/);
  const settingsTabBar = /<nav[^>]+data-tabbar[^>]*>([\s\S]*?)<\/nav>/.exec(settingsHtml)!;
  expect(settingsTabBar[1]).not.toContain('aria-current="page"');
});
