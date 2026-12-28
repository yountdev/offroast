import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { exportDatabase, importFile } from "../scripts/restore/d1.mjs";

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "restore-d1-"));
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const API = "https://api.cloudflare.com/client/v4/accounts/acct/d1/database/db/";
const ok = (result: object) => Response.json({ success: true, result });

/** Answers each request in turn, and records them. */
function fake(answers: ((url: string, init?: RequestInit) => Response)[]) {
  const calls: { url: string; body?: unknown }[] = [];
  const request = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body });
    const answer = answers.shift();
    if (!answer) throw new Error(`Unexpected request to ${url}`);
    return answer(url, init);
  }) as typeof fetch;
  return { calls, target: { accountId: "acct", token: "t", databaseId: "db", request, pollMs: 0 } };
}

test("waits for the export, then saves the SQL", async () => {
  const { calls, target } = fake([
    () => ok({ status: "active", at_bookmark: "b1" }),
    () => ok({ status: "complete", at_bookmark: "b1", result: { signed_url: "https://r2.example/dump" } }),
    () => new Response("PRAGMA defer_foreign_keys=TRUE;\nCREATE TABLE t (a);"),
  ]);
  const file = join(dir, "out.sql");
  await exportDatabase(target, file);
  expect(await readFile(file, "utf8")).toBe("PRAGMA defer_foreign_keys=TRUE;\nCREATE TABLE t (a);");
  expect(calls.map((c) => [c.url, c.body])).toEqual([
    [`${API}export`, { output_format: "polling" }],
    [`${API}export`, { output_format: "polling", current_bookmark: "b1" }],
    ["https://r2.example/dump", undefined],
  ]);
});

test("refuses an export that isn't SQL, or that failed", async () => {
  const notSql = fake([() => ok({ signed_url: "https://r2.example/x" }), () => new Response("<html>")]);
  await expect(exportDatabase(notSql.target, join(dir, "bad.sql"))).rejects.toThrow("isn't SQL");
  const failed = fake([() => ok({ status: "error", error: "too big" })]);
  await expect(exportDatabase(failed.target, join(dir, "bad.sql"))).rejects.toThrow("too big");
  const denied = fake([() => Response.json({ success: false, errors: [{ code: 10000 }] }, { status: 403 })]);
  await expect(exportDatabase(denied.target, join(dir, "bad.sql"))).rejects.toThrow("HTTP 403");
});

test("uploads the file, checks it arrived whole, and waits for D1 to run it", async () => {
  const file = join(dir, "in.sql");
  await writeFile(file, "INSERT INTO t VALUES (1);");
  const etag = createHash("md5").update("INSERT INTO t VALUES (1);").digest("hex");
  const { calls, target } = fake([
    () => ok({ upload_url: "https://r2.example/up", filename: "f.sql" }),
    () => new Response(null, { headers: { ETag: `"${etag}"` } }),
    () => ok({ status: "active", at_bookmark: "b1" }),
    () => ok({ status: "complete", at_bookmark: "b2", result: { final_bookmark: "b3" } }),
  ]);
  expect(await importFile(target, file)).toBe("b3");
  expect(calls.map((c) => [c.url, c.url.startsWith(API) ? c.body : undefined])).toEqual([
    [`${API}import`, { action: "init", etag }],
    ["https://r2.example/up", undefined],
    [`${API}import`, { action: "ingest", etag, filename: "f.sql" }],
    [`${API}import`, { action: "poll", current_bookmark: "b1" }],
  ]);
});

test("stops before running SQL that didn't upload whole", async () => {
  const file = join(dir, "in.sql");
  await writeFile(file, "INSERT INTO t VALUES (1);");
  const { calls, target } = fake([
    () => ok({ upload_url: "https://r2.example/up", filename: "f.sql" }),
    () => new Response(null, { headers: { ETag: '"other"' } }),
  ]);
  await expect(importFile(target, file)).rejects.toThrow("doesn't match");
  expect(calls).toHaveLength(2);
});
