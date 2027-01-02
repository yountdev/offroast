import svelteRenderer from "@astrojs/svelte/server.js";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

interface MockState {
  readOnly: boolean;
  settings: { key: string; value: string }[];
  firstRoast: string | null;
}

const state: MockState = {
  readOnly: false,
  settings: [],
  firstRoast: null,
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
      return { results: [] };
    });
  },
};

vi.mock("cloudflare:workers", () => ({ env: { DB: db } }));

beforeEach(() => {
  state.readOnly = false;
  state.settings = [];
  state.firstRoast = null;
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

test("every signed-in page exposes keyboard_shortcuts_enabled on main", async () => {
  state.settings = [{ key: "keyboard_shortcuts_enabled", value: "0" }];
  expect(await mainTag("2026-12-23T10:00:00.000Z")).toContain('data-keyboard-shortcuts="0"');
  state.settings = [{ key: "keyboard_shortcuts_enabled", value: "1" }];
  expect(await mainTag("2026-12-23T10:00:00.000Z")).toContain('data-keyboard-shortcuts="1"');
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

test("App.astro hides TabBar, removes excess mobile main padding, and renders Back link on /add and /bags/:id/edit", async () => {
  for (const [url, title] of [
    ["https://offroast.example/add", "Add bag"],
    ["https://offroast.example/bags/7/edit", "Edit bag"],
    ["https://offroast.example/bags/7/edit/", "Edit bag"],
  ] as const) {
    const req = new Request(url);
    const html = await renderApp("2026-12-23T10:00:00.000Z", { title, back: true }, req);
    expect(html).not.toContain("data-tabbar");
    expect(html).toContain("data-back");
    const main = /<main id="main-content"[^>]*>/.exec(html)![0];
    expect(main).toContain("pb-0");
    expect(main).not.toContain("pb-[calc(6rem+env(safe-area-inset-bottom))]");
  }

  const detailReq = new Request("https://offroast.example/bags/7");
  const detailHtml = await renderApp("2026-12-23T10:00:00.000Z", { title: "Bag", back: true }, detailReq);
  expect(detailHtml).toContain("data-tabbar");
  expect(detailHtml).toContain("data-back");
  const detailMain = /<main id="main-content"[^>]*>/.exec(detailHtml)![0];
  expect(detailMain).toContain("pb-[calc(6rem+env(safe-area-inset-bottom))]");

  const queueReq = new Request("https://offroast.example/");
  const queueHtml = await renderApp("2026-12-23T10:00:00.000Z", { title: "Queue" }, queueReq);
  expect(queueHtml).toContain("data-tabbar");
  expect(queueHtml).not.toContain("data-back");
  const queueMain = /<main id="main-content"[^>]*>/.exec(queueHtml)![0];
  expect(queueMain).toContain("pb-[calc(6rem+env(safe-area-inset-bottom))]");
});

test("App.astro forwards backHref to [data-back] and marks Settings active on /orders/:id", async () => {
  const orderReq = new Request("https://offroast.example/orders/77");
  const html = await renderApp(
    "2026-12-23T10:00:00.000Z",
    { title: "H&S box", back: true, backHref: "/settings/prices" },
    orderReq,
  );
  expect(html).toMatch(/<a[^>]+href="\/settings\/prices"[^>]+data-back/);
  expect(html).toMatch(/<a[^>]+data-settings-link[^>]+aria-current="page"/);
  expect(html).toMatch(/<a[^>]+href="\/settings"[^>]+aria-current="page"/);
});
