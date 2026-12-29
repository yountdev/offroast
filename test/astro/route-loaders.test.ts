import svelteRenderer from "@astrojs/svelte/server.js";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

interface StageLog {
  stages: string[][];
}

interface MockState {
  settings: { key: string; value: string }[];
  bags: Record<string, unknown>[];
  orders: Record<string, unknown>[];
  user: { id: number; email: string; time_zone: string; webauthn_user_id: Uint8Array | null; created_at: string };
}

const state: MockState = {
  settings: [],
  bags: [],
  orders: [],
  user: {
    id: 1,
    email: "owner@example.com",
    time_zone: "UTC",
    webauthn_user_id: null,
    created_at: "2026-01-01T00:00:00.000Z",
  },
};

let log: StageLog = { stages: [] };
let inFlight = 0;

function trackStage<T>(sqls: string[], run: () => T): Promise<T> {
  if (inFlight === 0) log.stages.push([]);
  log.stages[log.stages.length - 1].push(...sqls);
  inFlight++;
  return Promise.resolve()
    .then(run)
    .finally(() => {
      inFlight--;
    });
}

function executeSql(sql: string): { results: unknown[] } {
  if (sql.includes("service_mode")) return { results: [] };
  if (sql.includes("MIN(roast_date)")) return { results: [{ first: state.bags[0]?.roast_date ?? null }] };
  if (sql.includes("FROM settings")) return { results: state.settings };
  if (sql.includes("FROM orders")) return { results: state.orders };
  if (sql.includes("FROM bags b") && sql.includes("LEFT JOIN roasters")) return { results: state.bags };
  if (sql.includes("FROM users WHERE id = ?")) return { results: [state.user] };
  return { results: [] };
}

interface FakeStatement {
  sql: string;
  params: unknown[];
  bind: (...params: unknown[]) => FakeStatement;
  first: () => Promise<unknown>;
  all: () => Promise<{ results: unknown[] }>;
  run: () => Promise<{ results: unknown[] }>;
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
      first() {
        return trackStage([sql], () => executeSql(sql).results[0] ?? null);
      },
      all() {
        return trackStage([sql], () => executeSql(sql));
      },
      run() {
        return trackStage([sql], () => ({ results: [] }));
      },
    };
    return stmt;
  },
  batch(stmts: FakeStatement[]) {
    return trackStage(
      stmts.map((s) => s.sql),
      () => stmts.map((s) => executeSql(s.sql)),
    );
  },
};

vi.mock("cloudflare:workers", () => ({ env: { DB: db } }));

const SESSION = {
  userId: 1,
  timeZone: "UTC",
  createdAt: "2026-12-20T10:00:00.000Z",
  tokenHash: "hash",
  device: "Test Browser",
};

async function renderPage(modulePath: string, url: string, params: Record<string, string> = {}) {
  const { default: Page } = await import(/* @vite-ignore */ modulePath);
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/svelte", renderer: svelteRenderer });
  const response = await container.renderToResponse(Page, {
    request: new Request(`https://coffee.example.com${url}`),
    params,
    locals: { session: SESSION } as never,
  });
  return response;
}

const settingsQueries = () =>
  log.stages.flat().filter((sql) => sql.includes("FROM settings") && !sql.includes("service_mode"));

beforeEach(() => {
  state.settings = [];
  state.bags = [];
  state.orders = [];
  log = { stages: [] };
  inFlight = 0;
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("route loader parallelization and SettingsShell settings forwarding", () => {
  test("/add gates order queries and queries settings once", async () => {
    state.settings = [
      { key: "price_tracking", value: "1" },
      { key: "rest_enabled", value: "1" },
    ];
    const resOn = await renderPage("../../src/pages/add.astro", "/add");
    expect(resOn.status).toBe(200);
    expect(log.stages).toHaveLength(3);
    expect(log.stages[1].some((s) => s.includes("FROM orders"))).toBe(true);
    expect(log.stages[2].some((s) => s.includes("service_mode"))).toBe(true);
    expect(settingsQueries()).toHaveLength(1);

    log = { stages: [] };
    state.settings = [{ key: "price_tracking", value: "0" }];
    const resOff = await renderPage("../../src/pages/add.astro", "/add");
    expect(log.stages.flat().some((sql) => sql.includes("FROM orders"))).toBe(false);
    expect(resOff.status).toBe(200);
    expect(log.stages).toHaveLength(2);
    expect(settingsQueries()).toHaveLength(1);
  });

  test("/rewind renders in-route eligibility states when unavailable and omits settingsQuery from layout", async () => {
    // No bags -> renders insufficient_history in-route without loading bags or re-reading settings in layout
    const lockedRes = await renderPage("../../src/pages/rewind.astro", "/rewind");
    expect(lockedRes.status).toBe(200);
    const lockedHtml = await lockedRes.text();
    expect(lockedHtml).toContain("Rewind unlocks after 30 full days of roasts");
    expect(lockedHtml).toContain("Add a bag with a roast date to start the clock");
    expect(log.stages).toHaveLength(2);
    expect(log.stages[1].some((s) => s.includes("service_mode"))).toBe(true);
    expect(log.stages[1].some((s) => s.includes("FROM settings") && !s.includes("service_mode"))).toBe(false);
    expect(settingsQueries()).toHaveLength(1);

    // Disabled in Settings -> renders disabled state in-route with link to /settings/app#rewind
    log = { stages: [] };
    state.settings = [{ key: "rewind_enabled", value: "0" }];
    const disabledRes = await renderPage("../../src/pages/rewind.astro", "/rewind");
    expect(disabledRes.status).toBe(200);
    const disabledHtml = await disabledRes.text();
    expect(disabledHtml).toContain("Yearly Rewind is turned off");
    expect(disabledHtml).toContain("/settings/app#rewind");
    expect(log.stages).toHaveLength(2);
    expect(settingsQueries()).toHaveLength(1);

    // With roast history > 1 month old -> loads the report before rendering the layout
    log = { stages: [] };
    state.settings = [
      { key: "rewind_enabled", value: "1" },
      { key: "price_tracking", value: "1" },
    ];
    state.bags = [
      {
        id: 1,
        name: "Worka",
        state: "empty",
        caffeine: "regular",
        decaf_method: null,
        low_caf_reason: null,
        product_url: null,
        image_key: null,
        region: null,
        producer: null,
        farm: null,
        amount_g: 250,
        roast_date: "2026-02-15",
        roast_level: null,
        agtron: null,
        rest_days: null,
        opened_on: null,
        emptied_on: null,
        order_id: null,
        item_cents: null,
        created_at: "2026-02-16 00:00:00",
        updated_at: "2026-02-16 00:00:00",
        roaster_id: null,
        roaster_name: null,
        roaster_rest_days: null,
        origin_id: null,
        origin_name: null,
      },
    ];
    const okRes = await renderPage("../../src/pages/rewind.astro", "/rewind");
    expect(okRes.status).toBe(200);
    expect(log.stages).toHaveLength(3);
    expect(log.stages[1].some((s) => s.includes("FROM orders"))).toBe(true);
    expect(log.stages[2].some((s) => s.includes("service_mode"))).toBe(true);
    expect(log.stages[2].some((s) => s.includes("FROM settings") && !s.includes("service_mode"))).toBe(false);
    expect(settingsQueries()).toHaveLength(1);
  });

  test("/settings/rest reads settings once and omits settingsQuery from loadAppLayout", async () => {
    state.settings = [{ key: "rest_enabled", value: "1" }];
    const res = await renderPage("../../src/pages/settings/rest.astro", "/settings/rest");
    expect(res.status).toBe(200);
    expect(log.stages).toHaveLength(2);
    expect(log.stages[1].some((s) => s.includes("service_mode"))).toBe(true);
    expect(log.stages[1].some((s) => s.includes("FROM settings") && !s.includes("service_mode"))).toBe(false);
    expect(settingsQueries()).toHaveLength(1);
  });

  test("/settings/[list] reads settings once for roasters and other lists and omits settingsQuery from loadAppLayout", async () => {
    state.settings = [{ key: "rest_enabled", value: "1" }];
    const roastersRes = await renderPage("../../src/pages/settings/[list].astro", "/settings/roasters", {
      list: "roasters",
    });
    expect(roastersRes.status).toBe(200);
    expect(log.stages).toHaveLength(2);
    expect(log.stages[1].some((s) => s.includes("service_mode"))).toBe(true);
    expect(log.stages[1].some((s) => s.includes("FROM settings") && !s.includes("service_mode"))).toBe(false);
    expect(settingsQueries()).toHaveLength(1);

    log = { stages: [] };
    const originsRes = await renderPage("../../src/pages/settings/[list].astro", "/settings/origins", {
      list: "origins",
    });
    expect(originsRes.status).toBe(200);
    expect(log.stages).toHaveLength(2);
    expect(log.stages[1].some((s) => s.includes("service_mode"))).toBe(true);
    expect(log.stages[1].some((s) => s.includes("FROM settings") && !s.includes("service_mode"))).toBe(false);
    expect(settingsQueries()).toHaveLength(1);
  });

  test("/settings/[list] returns the shared HTML 404 page with recovery links and runs no DB queries on unknown slugs", async () => {
    const res = await renderPage("../../src/pages/settings/[list].astro", "/settings/does-not-exist", {
      list: "does-not-exist",
    });

    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(log.stages).toHaveLength(0);

    const window = new Window();
    window.document.write(await res.text());
    const doc = window.document;

    expect(doc.querySelector("h1")?.textContent?.trim()).toBe("Page not found");
    expect(doc.querySelector("header[data-site-header]")).not.toBeNull();
    expect(doc.querySelector('footer nav[aria-label="Footer"]')).not.toBeNull();
    expect(doc.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex, nofollow");
    expect(doc.querySelector('nav[aria-label="Page not found"] a[href="/"]')).not.toBeNull();
    expect(doc.querySelector('nav[aria-label="Page not found"] a[href="/help"]')).not.toBeNull();
    expect(doc.querySelector('nav[aria-label="Page not found"] a[href="/demo"]')).not.toBeNull();
  });

  test("/settings/data renders export and recently deleted", async () => {
    const res = await renderPage("../../src/pages/settings/data.astro", "/settings/data");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Recently deleted");
    expect(settingsQueries()).toHaveLength(1);
  });

  test("/settings/account fetches settings in parallel and omits settingsQuery from loadAppLayout", async () => {
    const res = await renderPage("../../src/pages/settings/account.astro", "/settings/account");
    expect(res.status).toBe(200);
    const layoutStage = log.stages[log.stages.length - 1];
    expect(layoutStage.some((s) => s.includes("service_mode"))).toBe(true);
    expect(layoutStage.some((s) => s.includes("FROM settings") && !s.includes("service_mode"))).toBe(false);
    expect(settingsQueries()).toHaveLength(1);
  });

  test("/settings/prices batches settings and pricing queries in one stage and hides pricing data when price_tracking is off", async () => {
    state.orders = [
      {
        id: 7,
        seller: "Hidden Roaster",
        subscription_id: null,
        bags_per_box: null,
        subscription_name: null,
        ordered_on: "2026-12-01",
        items_cents: 2400,
        shipping_cents: 0,
        tax_cents: 0,
        discount_cents: 0,
        total_cents: 2400,
        note: null,
        bag_count: 1,
      },
    ];
    state.settings = [{ key: "price_tracking", value: "0" }];
    const resOff = await renderPage("../../src/pages/settings/prices.astro", "/settings/prices");
    expect(resOff.status).toBe(200);
    const htmlOff = await resOff.text();
    expect(htmlOff).not.toContain("Hidden Roaster");
    expect(log.stages[0].some((sql) => /\bFROM settings\b/i.test(sql))).toBe(true);
    expect(log.stages[0].some((sql) => /\bFROM orders\b/i.test(sql))).toBe(true);
    expect(settingsQueries()).toHaveLength(1);

    log = { stages: [] };
    state.settings = [{ key: "price_tracking", value: "1" }];
    const resOn = await renderPage("../../src/pages/settings/prices.astro", "/settings/prices");
    expect(resOn.status).toBe(200);
    const htmlOn = await resOn.text();
    expect(htmlOn).toContain("Hidden Roaster");
    expect(log.stages[0].some((sql) => /\bFROM settings\b/i.test(sql))).toBe(true);
    expect(log.stages[0].some((sql) => /\bFROM orders\b/i.test(sql))).toBe(true);
    expect(log.stages[0].some((sql) => /\bFROM subscriptions\b/i.test(sql))).toBe(true);
    expect(log.stages[0].some((sql) => /\bFROM sellers\b/i.test(sql))).toBe(true);
    expect(settingsQueries()).toHaveLength(1);
  });

  test("/stats forwards ?year= query parameter and /settings/prices forwards ?seller= query parameter", async () => {
    state.settings = [{ key: "price_tracking", value: "1" }];
    const statsRes = await renderPage("../../src/pages/stats.astro", "/stats?year=2024");
    expect(statsRes.status).toBe(200);
    expect(await statsRes.text()).toContain("Spending in 2024");

    log = { stages: [] };
    const pricesRes = await renderPage("../../src/pages/settings/prices.astro", "/settings/prices?seller=Sey%20Coffee");
    expect(pricesRes.status).toBe(200);
    const pricesHtml = await pricesRes.text();
    expect(pricesHtml).toContain("Sey Coffee");
  });
});
