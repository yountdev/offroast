import { existsSync } from "node:fs";
import init from "sql.js";
import { describe, expect, it } from "vitest";
import { adapter, populate } from "../src/demo/database";
import { freezeBag, getBag, listBags, thawBag } from "../src/lib/db/bags";
import { daysBetween } from "../src/shared/dates";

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
