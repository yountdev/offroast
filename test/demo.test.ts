import { readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { IDBFactory } from "fake-indexeddb";
import init from "sql.js";
import { describe, expect, it, vi } from "vitest";
import { adapter } from "../src/demo/adapter";
import { open } from "../src/demo/database";
import { load } from "../src/demo/load";
import { REPLACED_IMAGES } from "../src/demo/replaced-images";
import { populate } from "../src/demo/seed";
import { SEED_DAY, shiftDates } from "../src/demo/snapshot";
import { loadQueue } from "../src/views/Queue";
import { createBag, freezeBag, getBag, listBags, thawBag } from "../src/lib/db/bags";
import { deleteBag } from "../src/lib/db/trash";
import { bagCreate } from "../src/shared/schemas";
import { daysBetween } from "../src/shared/dates";
import { listOrders, listSubscriptions, loadSpend } from "../src/lib/db/pricing";
import { getSettings } from "../src/lib/db/stats";
import { OWNER_ID } from "../src/lib/auth/users";

async function queueOn(today: string) {
  const SQL = await init();
  const sql = new SQL.Database();
  populate(sql, today);
  const db = adapter(sql);
  const [settings, data] = await Promise.all([getSettings(db, OWNER_ID), loadQueue(db, OWNER_ID, today)]);
  sql.close();
  return { today, settings, data };
}

describe("browser demo", () => {
  it("keeps the first-visit Queue snapshot current (run vitest -u to refresh it)", async () => {
    const snapshot = await queueOn(SEED_DAY);
    await expect(JSON.stringify(snapshot, null, 2) + "\n").toMatchFileSnapshot("../src/demo/queue-snapshot.json");
  });

  it("shifts the Queue snapshot to match a real load on any day", async () => {
    const day = "2028-02-29";
    expect(shiftDates(await queueOn(SEED_DAY), daysBetween(SEED_DAY, day))).toEqual(await queueOn(day));
  });

  it("shifts the collection without changing ages or sharing edits", async () => {
    const SQL = await init();
    const first = new SQL.Database();
    const today = "2028-02-29";
    populate(first, today);
    const db = adapter(first);
    const bags = await listBags(db, OWNER_ID, {}, today);
    expect(bags).toHaveLength(96);
    expect(bags.every((b) => b.image_key && existsSync("public/demo-bags/" + b.image_key.split("/").pop()))).toBe(true);
    expect(daysBetween(bags.find((b) => b.id === 1)!.roast_date!, today)).toBe(daysBetween("2026-01-12", "2026-12-13"));
    const sealed = bags.find((b) => b.state === "sealed")!;
    const second = new SQL.Database(first.export());
    await freezeBag(db, OWNER_ID, sealed.id, today);
    expect((await getBag(adapter(second), OWNER_ID, sealed.id, today)).state).toBe("sealed");
    const restored = new SQL.Database(first.export());
    expect((await getBag(adapter(restored), OWNER_ID, sealed.id, today)).state).toBe("frozen");
    await thawBag(adapter(restored), OWNER_ID, sealed.id, today);
    expect((await getBag(adapter(restored), OWNER_ID, sealed.id, today)).state).toBe("sealed");
    first.close();
    second.close();
    restored.close();
  });

  it("adds a bag as frozen", async () => {
    const SQL = await init();
    const sql = new SQL.Database();
    populate(sql, "2026-12-13");
    const { today: _today, ...input } = bagCreate.parse({ name: "Frozen on arrival", state: "sealed", frozen: true });
    const bag = await createBag(adapter(sql), OWNER_ID, input, "2026-12-13");
    expect(bag).toMatchObject({ state: "frozen", freezes: [expect.objectContaining({ started_on: "2026-12-13", state_before: "sealed" })] });
    sql.close();
  });

  it("prevents stale tabs from overwriting edits or restoring reset photos", async () => {
    await init();
    vi.stubGlobal("indexedDB", new IDBFactory());
    try {
      const [first, stale] = await Promise.all([open(), open()]);
      expect([first, stale].filter((store) => store.seededToday)).toHaveLength(1);
      const rename = (db: D1Database) => db.prepare("UPDATE bags SET name='Changed' WHERE id=1").run();
      await first.write(async (db) => {
        await rename(db);
        await db.prepare("INSERT INTO photos VALUES ('old', X'00', 'image/png')").run();
      });
      await expect(stale.write((db) => db.prepare("UPDATE bags SET name='Old' WHERE id=1").run())).rejects.toThrow(/another tab/);
      const second = await open();
      expect(second.seededToday).toBeUndefined();
      expect(await second.db.prepare("SELECT name FROM bags WHERE id=1").first()).toEqual({ name: "Changed" });
      await first.restart();
      await expect(second.write(rename)).rejects.toThrow(/another tab/);
      const reopened = await open();
      expect(await reopened.db.prepare("SELECT key FROM photos").first()).toBeNull();
      await reopened.write(rename);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reseeds a demo saved before the latest migration", async () => {
    const factory = new IDBFactory();
    vi.stubGlobal("indexedDB", factory);
    const collection = () =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const req = factory.open("offroast-demo", 1);
        req.onupgradeneeded = () => req.result.createObjectStore("collection");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    try {
      const before = await collection();
      await new Promise<void>((resolve) => {
        const tx = before.transaction("collection", "readwrite");
        tx.objectStore("collection").put(new Uint8Array([1]), "v8-0016_sync");
        tx.oncomplete = () => resolve();
      });
      const store = await open();
      expect(store.seededToday).toBeDefined();
      expect((await listSubscriptions(store.db, OWNER_ID)).some((s) => s.ended)).toBe(true);
      const after = await collection();
      const keys = await new Promise<IDBValidKey[]>((resolve) => {
        const req = after.transaction("collection").objectStore("collection").getAllKeys();
        req.onsuccess = () => resolve(req.result);
      });
      const latest = (await readdir("migrations")).filter((f) => f.endsWith(".sql")).sort().at(-1)!.replace(".sql", "");
      expect(keys).toEqual([`v8-${latest}`]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each(["4-acf3eaff145d", "4-5c14f4bf8289"])("updates saved demo image %s and keeps edits", async (oldImage) => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    const file = (name: string) => `images/bags/${name}.webp`;
    try {
      const saved = await open();
      let added = 0;
      await saved.write(async (db) => {
        for (const [from, to] of Object.entries(REPLACED_IMAGES))
          await db.prepare("UPDATE bags SET image_key=? WHERE image_key=?").bind(file(from), file(to)).run();
        await db.prepare("UPDATE bags SET name='Renamed', image_key=? WHERE id=4").bind(file(oldImage)).run();
        await db.prepare("UPDATE bags SET image_key='upload-5' WHERE id=5").run();
        await db.prepare("UPDATE bags SET image_key=NULL WHERE id=7").run();
        await deleteBag(db, OWNER_ID, 13);
        added = (await createBag(db, OWNER_ID, bagCreate.parse({ name: "Mine", state: "sealed" }), "2026-12-13")).id;
      });

      const store = await open();
      expect(store.seededToday).toBeUndefined();
      const check = async () => {
        const bags = await listBags(store.db, OWNER_ID, {}, "2026-12-13");
        const image = (id: number) => bags.find((b) => b.id === id)!.image_key;
        expect(bags.filter((b) => b.image_key && b.image_key !== "upload-5" && !existsSync("public/demo-bags/" + b.image_key.split("/").pop()))).toEqual([]);
        expect(bags.find((b) => b.id === 4)).toMatchObject({ name: "Renamed", image_key: file(REPLACED_IMAGES[oldImage]) });
        expect(image(1)).toBe(file(REPLACED_IMAGES["1-79abf5b8e265"]));
        expect(image(5)).toBe("upload-5");
        expect(image(7)).toBeNull();
        expect(bags.find((b) => b.id === added)!.name).toBe("Mine");
      };
      await check();
      await expect(store.write(async () => { throw new Error("failed edit"); })).rejects.toThrow("failed edit");
      await check();
      expect(await store.db.prepare("SELECT image_key FROM deleted_bags").first()).toEqual({ image_key: file(REPLACED_IMAGES["13-9bd4610356b9"]) });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("falls back when workers are blocked and requests the sample Queue only on first open", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    const worker = vi.fn(class {
      constructor() { throw new Error("Worker blocked"); }
    });
    vi.stubGlobal("Worker", worker);
    const onFresh = vi.fn();
    try {
      const first = await open(onFresh);
      expect(first.seededToday).toBeDefined();
      await first.restart();
      expect((await open(onFresh)).seededToday).toBeUndefined();
      expect(onFresh).toHaveBeenCalledTimes(1);
      expect(worker).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reads settings once per demo screen and uses complete collections for Rewind", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    try {
      const store = await open();
      const db = store.db;
      const prepare = vi.spyOn(db, "prepare");
      for (const path of ["/", "/all", "/board", "/stats", "/bags/1"]) {
        vi.stubGlobal("location", new URL("https://example.org/demo#" + path));
        prepare.mockClear();
        const screen = await load({ ...store, db });
        const queries = prepare.mock.calls.map(([sql]) => sql);
        expect(queries.filter((sql) => sql.includes("SELECT key, value FROM settings"))).toHaveLength(1);
        if (["/all", "/board", "/stats"].includes(path)) {
          expect(queries.some((sql) => sql.includes("MIN(roast_date)"))).toBe(false);
          if (screen.page.view === "Stats") expect(screen.rewindOn).toBe(screen.page.data.showRewind);
        }
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("opens Settings on General, since the demo has no account", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory());
    const replaceState = vi.fn();
    vi.stubGlobal("history", { state: null, replaceState });
    try {
      const store = await open();
      for (const path of ["/settings", "/settings/account"]) {
        vi.stubGlobal("location", new URL("https://example.org/demo#" + path));
        expect((await load(store)).path).toBe("/settings/general");
        expect(replaceState).toHaveBeenLastCalledWith(null, "", "/demo#/settings/general");
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("prices every bag but one gift, with full boxes", async () => {
    const SQL = await init();
    const sql = new SQL.Database();
    populate(sql, "2026-12-13");
    const db = adapter(sql);
    expect((await listSubscriptions(db, OWNER_ID)).map((s) => [s.seller, s.bags_per_box, s.box_cents, s.active])).toEqual([
      ["H&S", 2, 3200, true],
      ["Sey", 1, 2700, true],
      ["Shoebox", 2, 3200, true],
      ["Hydrangea", 1, 3100, false],
      ["Onyx", 1, 3000, false],
    ]);
    const named = (await listSubscriptions(db, OWNER_ID)).filter((s) => s.name).map((s) => [s.seller, s.name, s.ended]);
    expect(named).toEqual([["Sey", "Filter", false], ["Onyx", "Explorer", true]]);
    const orders = await listOrders(db, OWNER_ID);
    expect(orders.every((o) => !o.summary.startsWith("No bags") && !o.summary.includes(" of "))).toBe(true);
    expect(await db.prepare("SELECT count(*) AS n FROM bags WHERE order_id IS NULL").first()).toEqual({ n: 1 });
    const spend = await loadSpend(db, OWNER_ID, "2026-12-13");
    expect(spend.orders).toBe(orders.length);
    expect(spend.box.orders).toBeGreaterThan(0);
    expect(spend.oneOff.orders).toBeGreaterThan(0);
    sql.close();
  });

  it("rolls back the entire batch when a statement fails", async () => {
    const SQL = await init();
    const sql = new SQL.Database();
    sql.run("CREATE TABLE items (id INTEGER PRIMARY KEY)");
    const db = adapter(sql);
    const insert = db.prepare("INSERT INTO items VALUES (?)").bind(1);
    await expect(db.batch([insert, insert])).rejects.toThrow();
    expect(await db.prepare("SELECT * FROM items").first()).toBeNull();
    sql.close();
  });
});
