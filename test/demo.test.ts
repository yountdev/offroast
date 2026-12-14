import { existsSync } from "node:fs";
import { IDBFactory } from "fake-indexeddb";
import init from "sql.js";
import { describe, expect, it, vi } from "vitest";
import { adapter, open, populate } from "../src/demo/database";
import { freezeBag, getBag, listBags, thawBag } from "../src/lib/db/bags";
import { daysBetween } from "../src/shared/dates";
import { bagPrice, getOrder, loadSpend } from "../src/lib/db/pricing";

describe("browser demo", () => {
  it("shifts the collection without changing ages or sharing edits", async () => {
    const SQL = await init();
    const first = new SQL.Database();
    const today = "2028-02-29";
    populate(first, today);
    const db = adapter(first);
    const bags = await listBags(db, {}, today);
    expect(bags).toHaveLength(88);
    expect(bags.every((b) => b.image_key && existsSync("public/demo-bags/" + b.image_key.split("/").pop()))).toBe(true);
    expect(daysBetween(bags.find((b) => b.id === 1)!.roast_date!, today)).toBe(daysBetween("2026-01-12", "2026-12-13"));
    const sealed = bags.find((b) => b.state === "sealed")!;
    const second = new SQL.Database(first.export());
    await freezeBag(db, sealed.id, today);
    expect((await getBag(adapter(second), sealed.id, today)).state).toBe("sealed");
    const restored = new SQL.Database(first.export());
    expect((await getBag(adapter(restored), sealed.id, today)).state).toBe("frozen");
    await thawBag(adapter(restored), sealed.id, today);
    expect((await getBag(adapter(restored), sealed.id, today)).state).toBe("sealed");
    first.close();
    second.close();
    restored.close();
  });

  it("prevents stale tabs from overwriting edits or restoring reset photos", async () => {
    await init();
    vi.stubGlobal("indexedDB", new IDBFactory());
    try {
      const [first, stale] = await Promise.all([open(), open()]);
      const rename = (db: D1Database) => db.prepare("UPDATE bags SET name='Changed' WHERE id=1").run();
      await first.write(async (db) => {
        await rename(db);
        await db.prepare("INSERT INTO photos VALUES ('old', X'00', 'image/png')").run();
      });
      await expect(stale.write((db) => db.prepare("UPDATE bags SET name='Old' WHERE id=1").run())).rejects.toThrow(/another tab/);
      const second = await open();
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

  it("previews pricing with orders that add up", async () => {
    const SQL = await init();
    const sql = new SQL.Database();
    populate(sql, "2026-12-13");
    const db = adapter(sql);
    for (let id = 1; id <= 20; id++) {
      const order = (await getOrder(db, id))!;
      expect(order.bags.reduce((a, b) => a + b.cost_cents, 0) + order.missing_cents).toBe(order.total_cents);
    }
    expect(await bagPrice(db, 53)).toMatchObject({ cost_cents: 2000, order: { summary: "4 bags, $68" } });
    expect(await bagPrice(db, 63)).toMatchObject({ cost_cents: 1600, per100_cents: 1600 });
    expect((await getOrder(db, 2))!.missing).toBe(2);
    const spend = await loadSpend(db, "2026-12-13");
    expect(spend.pricedBags).toBe(28);
    expect(spend.months).toHaveLength(12);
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
