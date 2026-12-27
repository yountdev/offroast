import { readFileSync } from "node:fs";
import svelteRenderer from "@astrojs/svelte/server.js";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { beforeEach, describe, expect, test, vi } from "vitest";

const executedSql: string[] = [];

interface FakeStatement {
  sql: string;
  params: unknown[];
  bind: (...params: unknown[]) => FakeStatement;
  first: <T = unknown>(col?: string) => Promise<T | null>;
  all: () => Promise<{ results: unknown[] }>;
  run: () => Promise<{ results: unknown[] }>;
}

function answerFor(sql: string): unknown[] {
  if (sql.includes("FROM users")) {
    return [
      { email: "owner@example.com", time_zone: "America/New_York", webauthn_user_id: new Uint8Array([1, 2, 3, 4]) },
    ];
  }
  return [];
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
      async first<T = unknown>(col?: string): Promise<T | null> {
        executedSql.push(sql);
        const row = answerFor(sql)[0] as Record<string, unknown> | undefined;
        if (!row) return null;
        return (col ? row[col] : row) as T;
      },
      async all() {
        executedSql.push(sql);
        return { results: answerFor(sql) };
      },
      async run() {
        executedSql.push(sql);
        return { results: [] };
      },
    };
    return stmt;
  },
  async batch(stmts: FakeStatement[]) {
    return stmts.map((s) => {
      executedSql.push(s.sql);
      return { results: answerFor(s.sql) };
    });
  },
};

vi.mock("cloudflare:workers", () => ({ env: { DB: db } }));

beforeEach(() => {
  executedSql.length = 0;
});

async function renderAccountPage() {
  const path = "../../src/pages/settings/account.astro";
  const { default: AccountPage } = await import(/* @vite-ignore */ path);
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/svelte", renderer: svelteRenderer });
  container.addClientRenderer({ name: "@astrojs/svelte", entrypoint: "@astrojs/svelte/client.js" });
  return container.renderToString(AccountPage, {
    request: new Request("https://coffee.example.com/settings/account"),
    locals: {
      session: {
        idHash: "sess-1",
        userId: 1,
        timeZone: "America/New_York",
        method: "passkey",
        createdAt: "2026-12-20T10:00:00.000Z",
        expiresAt: "2027-01-20T10:00:00.000Z",
      },
    } as never,
  });
}

describe("/settings/account SSR regression", () => {
  test("does not query exportSummary tables on SSR and keeps ExportData props under 100 bytes", async () => {
    const html = await renderAccountPage();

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

  test("account.astro source does not import/call exportSummary or pass bags props to ExportData", () => {
    const source = readFileSync("src/pages/settings/account.astro", "utf8");
    expect(source).not.toContain("exportSummary");
    expect(source).not.toMatch(/<ExportData\b[^>]*\bbags=/);
  });
});
