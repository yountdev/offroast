import { Window } from "happy-dom";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { OWNER_ID } from "../../src/lib/auth/users";
import { createBag } from "../../src/lib/db/bags";
import { createOrder } from "../../src/lib/db/pricing";
import { setRestEnabled } from "../../src/lib/db/rest";
import { updateSettings } from "../../src/lib/db/stats";
import { bagCreate, orderCreate } from "../../src/shared/schemas";
import {
  cloudflareWorkers,
  createSvelteContainer,
  type LocalD1,
  renderPage as renderD1Page,
  settleWorkersWork,
  startD1Workers,
} from "./d1-container";

vi.mock("cloudflare:workers", async () => (await import("./d1-container")).cloudflareWorkers);

const TODAY = "2026-12-20";

interface StageLog {
  stages: string[][];
}

interface InstrumentedStatement extends D1PreparedStatement {
  readonly _sql: string;
  readonly _raw: D1PreparedStatement;
}

let d1: LocalD1;
let container: Awaited<ReturnType<typeof createSvelteContainer>>;
let log: StageLog = { stages: [] };
let inFlight = 0;

function trackStage<T>(sqls: string[], run: () => Promise<T>): Promise<T> {
  if (inFlight === 0) log.stages.push([]);
  log.stages[log.stages.length - 1].push(...sqls);
  inFlight++;
  return run().finally(() => {
    inFlight--;
  });
}

function wrapStatement(sql: string, raw: D1PreparedStatement): InstrumentedStatement {
  return {
    _sql: sql,
    _raw: raw,
    bind(...values: unknown[]) {
      return wrapStatement(sql, raw.bind(...values));
    },
    first<T = unknown>(colName?: string) {
      return trackStage([sql], () =>
        colName === undefined ? raw.first<T>() : raw.first<T>(colName),
      ) as Promise<T | null>;
    },
    run<T = Record<string, unknown>>() {
      return trackStage([sql], () => raw.run<T>());
    },
    all<T = Record<string, unknown>>() {
      return trackStage([sql], () => raw.all<T>());
    },
    raw<T = unknown[]>(options?: { columnNames?: boolean }) {
      return trackStage(
        [sql],
        () => (options ? raw.raw<T>(options as { columnNames: true }) : raw.raw<T>()) as Promise<unknown>,
      );
    },
  } as unknown as InstrumentedStatement;
}

function instrumentDb(realDb: D1Database): D1Database {
  return {
    prepare(sql: string) {
      return wrapStatement(sql, realDb.prepare(sql));
    },
    batch<T = unknown>(statements: D1PreparedStatement[]) {
      const wrapped = statements as InstrumentedStatement[];
      return trackStage(
        wrapped.map((s) => s._sql),
        () => realDb.batch<T>(wrapped.map((s) => s._raw)),
      );
    },
    exec(sql: string) {
      return trackStage([sql], () => realDb.exec(sql));
    },
    withSession: realDb.withSession?.bind(realDb),
    dump: realDb.dump?.bind(realDb),
  } as D1Database;
}

async function renderPage(modulePath: string, url: string, params: Record<string, string> = {}) {
  return renderD1Page(container, modulePath, { url, params });
}

const settingsQueries = () =>
  log.stages.flat().filter((sql) => sql.includes("FROM settings") && !sql.includes("service_mode"));

beforeAll(async () => {
  d1 = await startD1Workers();
  cloudflareWorkers.env.DB = instrumentDb(d1.db);
  container = await createSvelteContainer();
}, 60_000);

afterAll(async () => {
  await settleWorkersWork();
  await d1?.dispose();
});

beforeEach(async () => {
  await d1.reset();
  log = { stages: [] };
  inFlight = 0;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("route loader parallelization and SettingsShell settings forwarding", () => {
  test("/add gates order queries and queries settings once", async () => {
    await updateSettings(d1.db, OWNER_ID, { price_tracking: true });
    await setRestEnabled(d1.db, OWNER_ID, true);
    const resOn = await renderPage("../../src/pages/add.astro", "/add");
    expect(resOn.status).toBe(200);
    expect(log.stages).toHaveLength(3);
    expect(log.stages[1].some((s) => s.includes("FROM orders"))).toBe(true);
    expect(log.stages[2].some((s) => s.includes("service_mode"))).toBe(true);
    expect(settingsQueries()).toHaveLength(1);

    log = { stages: [] };
    await updateSettings(d1.db, OWNER_ID, { price_tracking: false });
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
    await updateSettings(d1.db, OWNER_ID, { rewind_enabled: false });
    const disabledRes = await renderPage("../../src/pages/rewind.astro", "/rewind");
    expect(disabledRes.status).toBe(200);
    const disabledHtml = await disabledRes.text();
    expect(disabledHtml).toContain("Yearly Rewind is turned off");
    expect(disabledHtml).toContain("/settings/app#rewind");
    expect(log.stages).toHaveLength(2);
    expect(settingsQueries()).toHaveLength(1);

    // With roast history > 1 month old -> loads the report before rendering the layout
    log = { stages: [] };
    await updateSettings(d1.db, OWNER_ID, { rewind_enabled: true, price_tracking: true });
    const { today: _today, ...bag } = bagCreate.parse({
      name: "Worka",
      roaster: "Sey Coffee",
      origin: "Ethiopia",
      state: "empty",
      roast_date: "2026-02-15",
      amount_g: 250,
    });
    await createBag(d1.db, OWNER_ID, bag, TODAY);

    const okRes = await renderPage("../../src/pages/rewind.astro", "/rewind");
    expect(okRes.status).toBe(200);
    expect(log.stages).toHaveLength(3);
    expect(log.stages[1].some((s) => s.includes("FROM orders"))).toBe(true);
    expect(log.stages[2].some((s) => s.includes("service_mode"))).toBe(true);
    expect(log.stages[2].some((s) => s.includes("FROM settings") && !s.includes("service_mode"))).toBe(false);
    expect(settingsQueries()).toHaveLength(1);
  });

  test("/settings/rest reads settings once and omits settingsQuery from loadAppLayout", async () => {
    await setRestEnabled(d1.db, OWNER_ID, true);
    const res = await renderPage("../../src/pages/settings/rest.astro", "/settings/rest");
    expect(res.status).toBe(200);
    expect(log.stages).toHaveLength(2);
    expect(log.stages[1].some((s) => s.includes("service_mode"))).toBe(true);
    expect(log.stages[1].some((s) => s.includes("FROM settings") && !s.includes("service_mode"))).toBe(false);
    expect(settingsQueries()).toHaveLength(1);
  });

  test("/settings/[list] reads settings once for roasters and other lists and omits settingsQuery from loadAppLayout", async () => {
    await setRestEnabled(d1.db, OWNER_ID, true);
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
    const order = orderCreate.parse({
      seller: "Hidden Roaster",
      ordered_on: "2026-12-01",
      total_cents: 2400,
    });
    await createOrder(d1.db, OWNER_ID, order);
    await updateSettings(d1.db, OWNER_ID, { price_tracking: false });

    const resOff = await renderPage("../../src/pages/settings/prices.astro", "/settings/prices");
    expect(resOff.status).toBe(200);
    const htmlOff = await resOff.text();
    expect(htmlOff).not.toContain("Hidden Roaster");
    expect(log.stages[0].some((sql) => /\bFROM settings\b/i.test(sql))).toBe(true);
    expect(log.stages[0].some((sql) => /\bFROM orders\b/i.test(sql))).toBe(true);
    expect(settingsQueries()).toHaveLength(1);

    log = { stages: [] };
    await updateSettings(d1.db, OWNER_ID, { price_tracking: true });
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
    await updateSettings(d1.db, OWNER_ID, { price_tracking: true });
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
