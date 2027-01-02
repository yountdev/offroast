import { IDBFactory } from "fake-indexeddb";
import initSqlJs from "sql.js";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { addedBags, readAddedBags } from "../src/demo/added";
import { adapter } from "../src/demo/adapter";
import { SNAPSHOT } from "../src/demo/database";
import { populate } from "../src/demo/seed";
import { importDemoBags } from "../src/lib/db/demo-import";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag, getBag } from "../src/lib/db/bags";
import { demoBags, type DemoBag } from "../src/shared/demo-bags";
import { bagCreate } from "../src/shared/schemas";
import { localD1 } from "./helpers/d1";

const TODAY = "2026-12-13";
const NEW = 2;
let d1: Awaited<ReturnType<typeof localD1>>;
beforeAll(async () => {
  d1 = await localD1();
});
afterAll(() => d1.dispose());
beforeEach(async () => {
  await d1.reset();
  await d1.db
    .prepare(
      "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (?, 'b@example.com', X'02', '', '')",
    )
    .bind(NEW)
    .run();
});

async function demo() {
  const sql = new (await initSqlJs()).Database();
  populate(sql, TODAY);
  return sql;
}
const send = (bags: ReturnType<typeof addedBags>) => demoBags.parse(bags.map(({ title: _, ...bag }) => bag));

test("only bags added in the demo come along, with their roaster, tags and freezes", async () => {
  const sql = await demo();
  expect(addedBags(sql)).toEqual([]);
  const last = Number(sql.exec("SELECT max(id) FROM bags")[0].values[0][0]);
  sql.run("UPDATE roasters SET rest_min_days = 33 WHERE id = (SELECT min(id) FROM roasters)");
  const roaster = sql.exec("SELECT id, name FROM roasters ORDER BY id LIMIT 1")[0].values[0];
  sql.run("UPDATE bags SET name = 'Edited sample' WHERE id = 1");
  // A new bag can get a deleted sample's id.
  sql.run(`DELETE FROM bag_tags WHERE bag_id = ${last}`);
  sql.run(`DELETE FROM freezes WHERE bag_id = ${last}`);
  sql.run(`DELETE FROM bags WHERE id = ${last}`);
  sql.run(
    `INSERT INTO bags (user_id, name, state, roaster_id, amount_g, roast_date) VALUES (1, 'Mine', 'frozen', ?, 250, '2026-12-01')`,
    [roaster[0]],
  );
  sql.run(
    `INSERT INTO freezes (user_id, bag_id, started_on, state_before) VALUES (1, ${last}, '2026-12-05', 'sealed')`,
  );
  sql.run(
    `INSERT INTO bag_tags (user_id, bag_id, tag_id) SELECT 1, ${last}, id FROM tags WHERE kind = 'tasting_note' ORDER BY id LIMIT 2`,
  );
  sql.run("INSERT INTO bags (user_id, name, state) VALUES (1, 'Second', 'sealed')");

  const added = addedBags(sql);
  expect(added.map((b) => b.title)).toEqual(["Mine", "Second"]);
  const made = await importDemoBags(d1.db, NEW, send(added));
  expect(made.map((m) => m.key)).toEqual(added.map((b) => b.key));
  const mine = await getBag(d1.db, NEW, made[0].id, TODAY);
  expect(mine).toMatchObject({
    name: "Mine",
    state: "frozen",
    amount_g: 250,
    days_rested: 4,
    roaster: { name: roaster[1] },
  });
  expect(mine.tasting_notes).toHaveLength(2);
  const kept = (table: string, column: string) =>
    `SELECT name, ${column} FROM ${table} WHERE name IN (SELECT value FROM json_each(?)) ORDER BY name`;
  for (const [table, column, names] of [
    ["roasters", "rest_min_days", [String(roaster[1])]],
    ["tags", "family", mine.tasting_notes.map((t) => t.name)],
  ] as const) {
    const copied = await d1.db.prepare(kept(table, column)).bind(JSON.stringify(names)).raw();
    expect(copied, table).toEqual(sql.exec(kept(table, column), [JSON.stringify(names)])[0].values);
  }
  expect((await getBag(d1.db, NEW, made[1].id, TODAY)).tasting_notes).toEqual([]);
  for (const table of ["bags", "bag_tags", "freezes", "roasters", "tags"])
    expect(
      await d1.db.prepare(`SELECT count(*) AS n FROM ${table} WHERE user_id <> ?`).bind(NEW).first("n"),
      table,
    ).toBe(0);
});

test("notes keep their order, also from a demo saved before it was stored", async () => {
  const order = (sql: Awaited<ReturnType<typeof demo>>) =>
    addedBags(sql)[0]
      .tags.filter((t) => t.kind === "tasting_note")
      .map((t) => t.name);
  const sql = await demo();
  const input = bagCreate.parse({ name: "Mine", processing: ["Washed"], tasting_notes: ["Plum", "Apple", "Jasmine"] });
  await createBag(adapter(sql), OWNER_ID, input, TODAY);
  const [{ id }] = await importDemoBags(d1.db, NEW, send(addedBags(sql)));
  expect((await getBag(d1.db, NEW, id, TODAY)).tasting_notes.map((t) => t.name)).toEqual(["Plum", "Apple", "Jasmine"]);
  sql.run("ALTER TABLE bag_tags DROP COLUMN position");
  expect(order(sql)).toEqual(["Plum", "Apple", "Jasmine"]);
});

const bag = (over: Partial<DemoBag> = {}) => ({
  key: "1",
  name: "A",
  state: "sealed",
  opened_on: null,
  emptied_on: null,
  tags: [],
  freezes: [],
  ...over,
});

test("copying twice, even at once, makes one set of bags, and re-importing a subset is idempotent", async () => {
  const bags = demoBags.parse([
    bag(),
    bag({
      key: "2",
      freezes: [{ started_on: "2026-12-01", ended_on: "2026-12-02", state_before: "sealed", mode: "bag" }],
    }),
  ]);
  const results = await Promise.allSettled([importDemoBags(d1.db, NEW, bags), importDemoBags(d1.db, NEW, bags)]);
  const made = await importDemoBags(d1.db, NEW, bags);
  expect(made.map((m) => m.key)).toEqual(["1", "2"]);
  expect(results).toEqual(Array(2).fill({ status: "fulfilled", value: made }));
  const subset = await importDemoBags(d1.db, NEW, bags.slice(0, 1));
  expect(subset).toEqual([made[0]]);
  expect(
    await d1.db.prepare("SELECT (SELECT count(*) FROM bags) || '/' || (SELECT count(*) FROM freezes) AS n").first("n"),
  ).toBe("2/1");
});

test("appends demo bags into non-empty accounts and skips existing (name, roast_date) matches", async () => {
  const existing = await createBag(
    d1.db,
    NEW,
    bagCreate.parse({ name: "Ethiopia Guji", state: "open", roast_date: "2026-12-01" }),
    TODAY,
  );
  const incoming = demoBags.parse([
    bag({ key: "1", name: "Ethiopia Guji", roast_date: "2026-12-01" }),
    bag({ key: "2", name: "Ethiopia Guji", roast_date: "2026-12-08" }),
    bag({ key: "3", name: "Kenya Nyeri", roast_date: "2026-12-05" }),
  ]);

  const first = await importDemoBags(d1.db, NEW, incoming);
  expect(first[0]).toEqual({ id: existing.id, key: "1", photo: true });
  expect(first[1].key).toBe("2");
  expect(first[1].id).not.toBe(existing.id);
  expect(first[2].key).toBe("3");
  expect(first[2].id).not.toBe(existing.id);

  // Repeated import stays idempotent and returns the same bag IDs without inserting duplicates.
  const second = await importDemoBags(d1.db, NEW, incoming);
  expect(second).toEqual(first);
  expect(await d1.db.prepare("SELECT count(*) AS n FROM bags WHERE user_id = ?").bind(NEW).first("n")).toBe(3);
});

test("a photo already in the account is never offered for replacement", async () => {
  const bags = demoBags.parse([bag()]);
  const [made] = await importDemoBags(d1.db, NEW, bags);
  expect(made.photo).toBe(true);
  // A retry after a lost reply can still send the photo.
  expect(await importDemoBags(d1.db, NEW, bags)).toEqual([made]);
  await d1.db.prepare("UPDATE bags SET image_key = 'images/mine' WHERE id = ?").bind(made.id).run();
  expect(await importDemoBags(d1.db, NEW, bags)).toEqual([{ ...made, photo: false }]);
});

test("unnamed bags from different roasters or origins and identical demo bags are all kept", async () => {
  await createBag(d1.db, NEW, bagCreate.parse({ roaster: "Onyx" }), TODAY);
  const bags = demoBags.parse([
    bag({ key: "1", name: "", roaster: "ONYX" }),
    bag({ key: "2", name: "", roaster: "onyx" }),
    bag({ key: "3", name: "", roaster: "Sey" }),
    bag({ key: "4", name: "", origin: "Kenya" }),
  ]);
  const first = await importDemoBags(d1.db, NEW, bags);
  expect(new Set(first.map((b) => b.id)).size).toBe(4);
  const again = await importDemoBags(d1.db, NEW, bags);
  expect(again.map((b) => b.id)).toEqual(first.map((b) => b.id));
  expect(await d1.db.prepare("SELECT count(*) AS n FROM bags WHERE user_id = ?").bind(NEW).first("n")).toBe(4);
});

test("bags that differ only in region, producer, weight or process are never treated as the same", async () => {
  const shared = { roaster: "Onyx", origin: "Ethiopia" };
  const guji = await createBag(
    d1.db,
    NEW,
    bagCreate.parse({ ...shared, region: "Guji", producer: "A", processing: ["Washed"] }),
    TODAY,
  );
  const washed = [{ kind: "processing" as const, name: "washed", family: null }];
  const same = { ...shared, name: "", region: "Guji", producer: "A", tags: washed };
  const made = await importDemoBags(
    d1.db,
    NEW,
    demoBags.parse([
      bag({ ...same, key: "1", region: "Sidama" }),
      bag({ ...same, key: "2", producer: "B" }),
      bag({ ...same, key: "3", amount_g: 250 }),
      bag({ ...same, key: "4", tags: [] }),
      bag({ ...same, key: "5" }),
    ]),
  );
  expect(new Set(made.map((m) => m.id)).size).toBe(5);
  expect(made.map((m) => m.id === guji.id)).toEqual([false, false, false, false, true]);
});

test("another account's matching bag is never used", async () => {
  const theirs = await createBag(d1.db, OWNER_ID, bagCreate.parse({ name: "A" }), TODAY);
  const [mine] = await importDemoBags(d1.db, NEW, demoBags.parse([bag()]));
  expect(mine.id).not.toBe(theirs.id);
  expect(await d1.db.prepare("SELECT user_id FROM bags WHERE id = ?").bind(mine.id).first("user_id")).toBe(NEW);
});

test("imported bags stop being offered without leaving the demo", async () => {
  const sql = await demo();
  sql.run("INSERT INTO bags (user_id, name, state, created_at) VALUES (1, 'Mine', 'sealed', 'a')");
  sql.run("INSERT INTO bags (user_id, name, state, created_at) VALUES (1, 'Second', 'sealed', 'b')");
  const [mine] = addedBags(sql);
  expect(addedBags(sql, new Set([`${mine.key} a`])).map((b) => b.title)).toEqual(["Second"]);
  expect(addedBags(sql, new Set([`${mine.key} z`])).map((b) => b.title)).toEqual(["Mine", "Second"]);
  expect(addedBags(sql)).toHaveLength(2);
});

test("the browser's data is checked", () => {
  const ok = (over: Partial<DemoBag>) => demoBags.safeParse([bag(over)]).success;
  expect(ok({})).toBe(true);
  expect(ok({ name: "" })).toBe(false);
  expect(ok({ state: "frozen" })).toBe(false);
  expect(ok({ product_url: "javascript:alert(1)" })).toBe(false);
  expect(
    ok({ freezes: [{ started_on: "2026-12-02", ended_on: "2026-12-01", state_before: "sealed", mode: "bag" }] }),
  ).toBe(false);
  expect(demoBags.safeParse(Array(201).fill(bag())).success).toBe(false);
});

async function saveDemoSnapshot(factory: IDBFactory, snapshot: Uint8Array) {
  await new Promise<void>((resolve, reject) => {
    const req = factory.open("offroast-demo", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("collection");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("collection", "readwrite");
      tx.objectStore("collection").put(snapshot, SNAPSHOT);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}

test("readAddedBags closes SQL.Database on empty reads, errors, and idempotent close(), and guards photo/markImported", async () => {
  const SQL = await initSqlJs();
  const closeSpy = vi.spyOn(SQL.Database.prototype, "close");

  // 1. Snapshot with only sample bags returns null and closes the SQLite handle.
  const factory1 = new IDBFactory();
  const sampleOnly = await demo();
  await saveDemoSnapshot(factory1, sampleOnly.export());
  sampleOnly.close();
  closeSpy.mockClear();

  vi.stubGlobal("indexedDB", factory1);
  try {
    expect(await readAddedBags()).toBeNull();
    expect(closeSpy).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }

  // 2. Corrupt/incomplete snapshot closes the SQLite handle before rethrowing.
  const factory2 = new IDBFactory();
  const emptyDb = new SQL.Database();
  await saveDemoSnapshot(factory2, emptyDb.export());
  emptyDb.close();
  closeSpy.mockClear();

  vi.stubGlobal("indexedDB", factory2);
  try {
    await expect(readAddedBags()).rejects.toThrow();
    expect(closeSpy).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }

  // 3. Snapshot with added bag + photo exposes idempotent close() and guards photo/markImported after close or SQL error.
  const factory3 = new IDBFactory();
  const withAdded = await demo();
  withAdded.run("INSERT INTO photos (key, data, mime) VALUES ('p1', ?, 'image/jpeg')", [new Uint8Array([0xff, 0xd8])]);
  withAdded.run("INSERT INTO bags (user_id, name, state, image_key) VALUES (1, 'Custom Bag', 'sealed', 'p1')");
  await saveDemoSnapshot(factory3, withAdded.export());
  withAdded.close();
  closeSpy.mockClear();

  vi.stubGlobal("indexedDB", factory3);
  try {
    const found = await readAddedBags();
    expect(found).not.toBeNull();
    expect(found!.bags).toHaveLength(1);
    const key = found!.bags[0].key;
    const file = found!.photo(key);
    expect(file).toBeInstanceOf(File);
    expect(file?.type).toBe("image/jpeg");

    // photo() reports SQL errors to the importer; markImported() swallows them.
    const execSpy = vi.spyOn(SQL.Database.prototype, "exec").mockImplementationOnce(() => {
      throw new Error("SQLite photo error");
    });
    expect(() => found!.photo(key)).toThrow("SQLite photo error");
    execSpy.mockImplementationOnce(() => {
      throw new Error("SQLite markImported error");
    });
    expect(() => found!.markImported([key])).not.toThrow();
    execSpy.mockRestore();

    // close() closes the SQLite handle idempotently and disables further SQL access safely.
    expect(closeSpy).not.toHaveBeenCalled();
    found!.close();
    found!.close();
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(() => found!.photo(key)).toThrow("closed");
    expect(() => found!.markImported([key])).not.toThrow();
  } finally {
    vi.unstubAllGlobals();
    closeSpy.mockRestore();
  }
});
