import { gunzipSync } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { reorderDump, splitStatements } from "../scripts/restore/reorder-dump.mjs";
import { dumpKeys, saveExport, startExport } from "../workers/backup/dump";

const config = { accountId: "acc", databaseId: "db", token: "secret" };
const DUMP = "PRAGMA defer_foreign_keys=TRUE;\nCREATE TABLE a (id INTEGER);\n";

function fakeBucket(existing: string[] = []) {
  const objects = new Map<string, ArrayBuffer>(existing.map((k) => [k, new ArrayBuffer(0)]));
  const bucket = {
    head: async (key: string) => (objects.has(key) ? {} : null),
    put: async (key: string, value: ArrayBuffer) => {
      if (objects.has(key)) throw new Error("ObjectLockedByBucketPolicy");
      objects.set(key, value);
    },
  } as unknown as R2Bucket;
  return { bucket, objects };
}

const api = (result: object, dump = DUMP) =>
  vi.fn(async (url: string | URL | Request) =>
    String(url).startsWith("https://api.cloudflare.com/") ? Response.json({ result }) : new Response(dump),
  ) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

it("adds a monthly dump on the first of the month", () => {
  expect(dumpKeys(new Date("2027-01-02T07:30:00Z"))).toEqual(["daily/2027-01-02.sql.gz"]);
  expect(dumpKeys(new Date("2027-02-01T07:30:00Z"))).toEqual(["daily/2027-02-01.sql.gz", "monthly/2027-02.sql.gz"]);
});

it("starts an export and reports failures", async () => {
  expect(await startExport(config, api({ at_bookmark: "b1" }))).toBe("b1");
  await expect(startExport(config, api({ status: "error", error: "nope" }))).rejects.toThrow("nope");
  await expect(startExport(config, (async () => new Response("", { status: 403 })) as typeof fetch)).rejects.toThrow("HTTP 403");
});

it("saves a gzipped dump under every key", async () => {
  const { bucket, objects } = fakeBucket();
  const request = api({ status: "complete", result: { signed_url: "https://dump.test/x" } });
  const keys = ["daily/2027-02-01.sql.gz", "monthly/2027-02.sql.gz"];
  expect(await saveExport(config, "b1", bucket, keys, request)).toEqual(keys);
  for (const key of keys) expect(gunzipSync(Buffer.from(objects.get(key)!)).toString()).toBe(DUMP);
  expect(JSON.parse(request.mock.calls[0]![1].body).current_bookmark).toBe("b1");
  // The API token must never go to the download host.
  expect(request.mock.calls[1]![1]).toBeUndefined();
});

it("fails until the export is ready, and refuses a file that isn't SQL", async () => {
  const { bucket, objects } = fakeBucket();
  await expect(saveExport(config, "b1", bucket, ["daily/x"], api({ status: "active" }))).rejects.toThrow("isn't ready");
  await expect(saveExport(config, "b1", bucket, ["daily/x"], api({ signed_url: "https://dump.test/x" }, "<html>"))).rejects.toThrow("isn't SQL");
  expect(objects.size).toBe(0);
});

it("skips locked dumps on a retry", async () => {
  const { bucket } = fakeBucket(["daily/x"]);
  const request = api({ signed_url: "https://dump.test/x" });
  expect(await saveExport(config, "b1", bucket, ["daily/x", "monthly/x"], request)).toEqual(["monthly/x"]);
  expect(await saveExport(config, "b1", bucket, ["daily/x", "monthly/x"], request)).toEqual([]);
});

const EXPORT = `PRAGMA defer_foreign_keys=TRUE;
CREATE TABLE bags (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, order_id INTEGER REFERENCES orders(id)); -- it's late
INSERT INTO "bags" ("id","name","order_id") VALUES(7,'Sey; "it''s"
-- not a comment',3);
CREATE TABLE sellers (id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE orders (id INTEGER PRIMARY KEY, seller_id INTEGER REFERENCES sellers(id));
INSERT INTO "orders" ("id","seller_id") VALUES(3,1);
INSERT INTO "sellers" ("id","name") VALUES(1,'Sey');
CREATE TABLE log (note TEXT);
DELETE FROM sqlite_sequence;
INSERT INTO "sqlite_sequence" ("name","seq") VALUES('bags',42);
CREATE TRIGGER bags_log AFTER INSERT ON bags BEGIN INSERT INTO log VALUES('a'); INSERT INTO log VALUES('b'); END;
`;

it("reorders a dump so parent rows load first", () => {
  const load = (sql: string) => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    for (const statement of splitStatements(sql)) db.exec(statement);
    return db;
  };
  expect(() => load(EXPORT)).toThrow(/no such table/);

  const db = load(reorderDump(EXPORT));
  expect(db.prepare("SELECT name, order_id FROM bags").get()).toEqual({ name: 'Sey; "it\'s"\n-- not a comment', order_id: 3 });
  expect(db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'bags'").get()).toEqual({ seq: 42 });
  expect(db.prepare("SELECT count(*) n FROM log").get()).toEqual({ n: 0 });
  db.exec("INSERT INTO bags (name) VALUES ('new')");
  expect(db.prepare("SELECT count(*) n FROM log").get()).toEqual({ n: 2 });
});

it("refuses a truncated dump", () => {
  expect(() => reorderDump(EXPORT.slice(0, -10))).toThrow();
});
