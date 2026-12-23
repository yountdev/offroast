import { gunzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { reorderDump, splitStatements } from "../scripts/restore/reorder-dump.mjs";
import { dumpKeys, saveDump } from "../workers/backup/dump";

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

/** Answers export calls with each state in turn, repeating the last one. */
const api = (states: object[], dump = DUMP) => {
  const queue = [...states];
  return vi.fn(async (url: string | URL | Request) =>
    String(url).startsWith("https://api.cloudflare.com/")
      ? Response.json({ result: queue.length > 1 ? queue.shift() : queue[0] })
      : new Response(dump),
  ) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
};
const READY = { status: "complete", result: { signed_url: "https://dump.test/x" } };
const save = (bucket: R2Bucket, keys: string[], request: typeof fetch) => saveDump(config, bucket, keys, request, 0);

it("offers the monthly dump every night, so a failed run on the 1st is made up later", () => {
  expect(dumpKeys(new Date("2027-02-02T07:30:00Z"))).toEqual(["daily/2027-02-02.sql.gz", "monthly/2027-02.sql.gz"]);
});

it("follows the newest bookmark and saves a gzipped dump under every key", async () => {
  const { bucket, objects } = fakeBucket();
  const request = api([{ at_bookmark: "b1" }, { at_bookmark: "b2" }, READY]);
  const keys = ["daily/2027-02-01.sql.gz", "monthly/2027-02.sql.gz"];
  expect(await save(bucket, keys, request)).toEqual(keys);
  for (const key of keys) expect(gunzipSync(Buffer.from(objects.get(key)!)).toString()).toBe(DUMP);
  const bookmarks = request.mock.calls.slice(0, 3).map((call) => JSON.parse(call[1].body).current_bookmark);
  expect(bookmarks).toEqual([undefined, "b1", "b2"]);
  // The API token must never go to the download host.
  expect(request.mock.calls[3]![1]).toBeUndefined();
});

it("starts a new export when retried after a failure", async () => {
  const { bucket } = fakeBucket();
  const request = api([{ at_bookmark: "b1" }, { status: "error", error: "cancelled" }, READY]);
  await expect(save(bucket, ["daily/x"], request)).rejects.toThrow("cancelled");
  expect(await save(bucket, ["daily/x"], request)).toEqual(["daily/x"]);
  expect(JSON.parse(request.mock.calls[2]![1].body).current_bookmark).toBeUndefined();
});

it("saves nothing when the export fails, stalls or isn't SQL", async () => {
  const { bucket, objects } = fakeBucket();
  await expect(save(bucket, ["daily/x"], (async () => new Response("", { status: 403 })) as typeof fetch)).rejects.toThrow("HTTP 403");
  await expect(save(bucket, ["daily/x"], api([{ at_bookmark: "b1" }]))).rejects.toThrow("too long");
  await expect(save(bucket, ["daily/x"], api([READY], "<html>"))).rejects.toThrow("isn't SQL");
  expect(objects.size).toBe(0);
});

it("skips dumps that are already saved, since the bucket is locked", async () => {
  const { bucket } = fakeBucket(["daily/x"]);
  expect(await save(bucket, ["daily/x", "monthly/x"], api([READY]))).toEqual(["monthly/x"]);
  const request = api([READY]);
  expect(await save(bucket, ["daily/x", "monthly/x"], request)).toEqual([]);
  expect(request).not.toHaveBeenCalled();
});

it("throws the dump away when maintenance starts during the export", async () => {
  const { bucket, objects } = fakeBucket();
  let paused = false;
  const request = (async (url: string) => {
    paused = true;
    return String(url).startsWith("https://api.cloudflare.com/") ? Response.json({ result: READY }) : new Response(DUMP);
  }) as unknown as typeof fetch;
  await expect(saveDump({ ...config, paused: () => paused }, bucket, ["daily/x"], request, 0)).rejects.toThrow("Maintenance started");
  expect(objects.size).toBe(0);
});

it("backs up the database the app uses", () => {
  const id = (file: string, key: string) => new RegExp(`"${key}": "([^"]+)"`).exec(readFileSync(file, "utf8"))?.[1];
  const appDatabase = id("wrangler.jsonc", "database_id");
  expect(appDatabase).toBeTruthy();
  expect(id("workers/backup/wrangler.jsonc", "DATABASE_ID")).toBe(appDatabase);
  expect(id("workers/backup/wrangler.jsonc", "database_id")).toBe(appDatabase);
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
