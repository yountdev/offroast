import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import {
  cloudflareWorkers,
  createSvelteContainer,
  type LocalD1,
  makeSession,
  settleWorkersWork,
  startD1Workers,
} from "./d1-container";

vi.mock("cloudflare:workers", async () => (await import("./d1-container")).cloudflareWorkers);

interface RecordedStatement extends D1PreparedStatement {
  readonly _sql: string;
  readonly _raw: D1PreparedStatement;
}

const executedSql: string[] = [];
let d1: LocalD1;
let container: Awaited<ReturnType<typeof createSvelteContainer>>;

function wrapStatement(sql: string, raw: D1PreparedStatement): RecordedStatement {
  return {
    _sql: sql,
    _raw: raw,
    bind(...values: unknown[]) {
      return wrapStatement(sql, raw.bind(...values));
    },
    first<T = unknown>(colName?: string) {
      executedSql.push(sql);
      return (colName === undefined ? raw.first<T>() : raw.first<T>(colName)) as Promise<T | null>;
    },
    run<T = Record<string, unknown>>() {
      executedSql.push(sql);
      return raw.run<T>();
    },
    all<T = Record<string, unknown>>() {
      executedSql.push(sql);
      return raw.all<T>();
    },
    raw<T = unknown[]>(options?: { columnNames?: boolean }) {
      executedSql.push(sql);
      return options ? raw.raw<T>(options as { columnNames: true }) : raw.raw<T>();
    },
  } as unknown as RecordedStatement;
}

function recordDb(realDb: D1Database): D1Database {
  return {
    prepare(sql: string) {
      return wrapStatement(sql, realDb.prepare(sql));
    },
    batch<T = unknown>(statements: D1PreparedStatement[]) {
      const wrapped = statements as RecordedStatement[];
      for (const s of wrapped) executedSql.push(s._sql);
      return realDb.batch<T>(wrapped.map((s) => s._raw));
    },
    exec(sql: string) {
      executedSql.push(sql);
      return realDb.exec(sql);
    },
    withSession: realDb.withSession?.bind(realDb),
    dump: realDb.dump?.bind(realDb),
  } as D1Database;
}

beforeAll(async () => {
  d1 = await startD1Workers();
  cloudflareWorkers.env.DB = recordDb(d1.db);
  container = await createSvelteContainer();
  container.addClientRenderer({ name: "@astrojs/svelte", entrypoint: "@astrojs/svelte/client.js" });
}, 60_000);

afterAll(async () => {
  await settleWorkersWork();
  await d1?.dispose();
});

beforeEach(async () => {
  await d1.reset();
  executedSql.length = 0;
});

async function renderDataPage() {
  const path = "../../src/pages/settings/data.astro";
  const { default: DataPage } = await import(/* @vite-ignore */ path);
  return container.renderToString(DataPage, {
    request: new Request("https://coffee.example.com/settings/data"),
    locals: {
      session: makeSession({
        idHash: "sess-1",
        timeZone: "America/New_York",
        createdAt: "2026-12-20T10:00:00.000Z",
        expiresAt: "2027-01-20T10:00:00.000Z",
      }),
    } as never,
  });
}

describe("/settings/data SSR regression", () => {
  test("does not query exportSummary tables on SSR and keeps ExportData props under 100 bytes", async () => {
    const html = await renderDataPage();

    // Must not run exportSummary queries against bags, roasters, origins, tags, or orders.
    // (App.astro layout may run SELECT MIN(roast_date) AS first FROM bags during Rewind season.)
    const exportTablePattern = /\bFROM\s+(bags|roasters|origins|tags|orders)\b/i;
    const offendingQueries = executedSql.filter(
      (sql) => exportTablePattern.test(sql) && !sql.includes("MIN(roast_date)"),
    );
    expect(offendingQueries).toEqual([]);

    // Extract ExportData island props from rendered HTML.
    const islandMatch = html.match(/<astro-island\b[^>]*component-url="[^"]*ExportData[^"]*"[^>]*>/);
    expect(islandMatch).not.toBeNull();

    const propsMatch = islandMatch![0].match(/\bprops=(?:"([^"]*)"|'([^']*)')/);
    expect(propsMatch, `Expected props attribute in ${islandMatch![0]}`).not.toBeNull();
    const rawProps = (propsMatch![1] ?? propsMatch![2]).replaceAll("&quot;", '"');
    expect(Buffer.byteLength(rawProps, "utf8")).toBeLessThan(100);

    const parsedProps = JSON.parse(rawProps) as Record<string, unknown>;
    expect(Object.keys(parsedProps)).toEqual(["today"]);
  });

  test("data.astro source does not import/call exportSummary or pass bags props to ExportData", () => {
    const source = readFileSync("src/pages/settings/data.astro", "utf8");
    expect(source).not.toContain("exportSummary");
    expect(source).not.toMatch(/<ExportData\b[^>]*\bbags=/);
  });

  test("uses narrow accountEmail and hasPasskey queries and passes expected props to ConfirmIdentity", async () => {
    const extractConfirmIdentityProps = (html: string) => {
      const islandMatch = html.match(/<astro-island\b[^>]*component-url="[^"]*ConfirmIdentity[^"]*"[^>]*>/);
      expect(islandMatch).not.toBeNull();
      const propsMatch = islandMatch![0].match(/\bprops=(?:"([^"]*)"|'([^']*)')/);
      expect(propsMatch, `Expected props attribute in ${islandMatch![0]}`).not.toBeNull();
      const rawProps = (propsMatch![1] ?? propsMatch![2]).replaceAll("&quot;", '"');
      return JSON.parse(rawProps) as Record<string, unknown>;
    };

    const htmlWithoutPasskey = await renderDataPage();

    expect(executedSql.filter((sql) => /\bFROM\s+(sessions|security_events)\b/i.test(sql))).toEqual([]);
    const passkeyQueries = executedSql.filter((sql) => /\bFROM\s+passkeys\b/i.test(sql));
    expect(passkeyQueries).toHaveLength(1);
    expect(passkeyQueries[0]).toMatch(/\bLIMIT\s+1\b/i);
    expect(passkeyQueries[0]).not.toMatch(/\bORDER\s+BY\b/i);
    expect(executedSql).toContain("SELECT email FROM users WHERE id = ?");
    expect(extractConfirmIdentityProps(htmlWithoutPasskey)).toEqual({
      email: [0, "owner@example.com"],
      hasPasskey: [0, false],
    });

    await d1.db
      .prepare(
        "INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, 0, '[]', ?, ?)",
      )
      .bind("pk-1", 1, new Uint8Array([1, 2, 3]), "MacBook", "2026-12-20T10:00:00.000Z")
      .run();
    executedSql.length = 0;

    const htmlWithPasskey = await renderDataPage();
    expect(executedSql.filter((sql) => /\bFROM\s+(sessions|security_events)\b/i.test(sql))).toEqual([]);
    expect(executedSql.filter((sql) => /\bFROM\s+passkeys\b/i.test(sql))).toEqual([
      "SELECT 1 FROM passkeys WHERE user_id = ? LIMIT 1",
    ]);
    expect(extractConfirmIdentityProps(htmlWithPasskey)).toEqual({
      email: [0, "owner@example.com"],
      hasPasskey: [0, true],
    });
  });
});
