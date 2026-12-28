import { readdir, readFile } from "node:fs/promises";
import init from "sql.js";
import { adapter } from "../src/demo/adapter";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { backupToSql } from "../scripts/restore/backup-to-sql.mjs";
import { addNote } from "../src/lib/db/notes";
import { createBag, freezeBag } from "../src/lib/db/bags";
import { buildExport } from "../src/lib/db/export";
import { createSubscription, updateOrder } from "../src/lib/db/pricing";
import { updateSettings } from "../src/lib/db/stats";
import { bagCreate, orderChoice } from "../src/shared/schemas";
import { localD1 } from "./helpers/d1";
import { OWNER_ID } from "../src/lib/auth/users";

let d1: Awaited<ReturnType<typeof localD1>>;
const db = () => d1.db;
const TODAY = "2026-12-10";
const NOW = new Date("2026-12-10T08:00:00Z");

beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(() => d1.reset());

const add = (fields: Record<string, unknown>) => {
  const { today: _today, ...bag } = bagCreate.parse({ name: "Test bag", ...fields });
  return createBag(db(), OWNER_ID, bag, TODAY);
};

it("restores a full backup, prices included", async () => {
  await updateSettings(db(), OWNER_ID, { price_tracking: true, weekly_grams: 175 });
  const { id: subscription } = await createSubscription(db(), OWNER_ID, {
    seller: "Hydrangea",
    bags_per_box: 2,
    price_cents: 5200,
    shipping_cents: 0,
    tax_cents: 0,
    active: true,
  });
  const order = (fields: Record<string, unknown>) => orderChoice.parse({ kind: "new", ordered_on: TODAY, ...fields });
  const first = await add({
    roaster: "Sey",
    origin: "Kenya",
    tasting_notes: ["Cherry", "Apple"],
    amount_g: 250,
    item_cents: 3000,
    order: order({ seller: "Sey", total_cents: 5400, shipping_cents: 900 }),
  });
  await add({ roaster: "Sey", amount_g: 250, item_cents: 1500, order: { kind: "existing", id: first.order_id } });
  await add({
    roaster: "Hydrangea",
    state: "open",
    order: order({ subscription_id: subscription, total_cents: 5200 }),
  });
  const note = "Roaster's choice; café\nSecond delivery";
  await updateOrder(db(), OWNER_ID, { id: first.order_id!, note });
  await freezeBag(db(), OWNER_ID, first.id, TODAY);

  await addNote(db(), OWNER_ID, first.id, 'Tom\'s pick; "sweet"\n-- 15g in, 250g out');

  const backup = await buildExport(db(), OWNER_ID, NOW);
  expect(backup.orders).toHaveLength(2);
  expect(backup.bag_notes).toHaveLength(1);
  expect(backup.bag_tags.map((t) => t.position)).toEqual([0, 1]);

  expect(backup.orders[0].note).toBe(note);

  const SQL = await init();
  const restored = new SQL.Database();
  try {
    restored.run("PRAGMA foreign_keys = ON");
    for (const file of (await readdir("migrations")).filter((name) => name.endsWith(".sql")).sort()) {
      restored.run(await readFile(`migrations/${file}`, "utf8"));
    }
    restored.run(backupToSql(backup));
    expect(await buildExport(adapter(restored), OWNER_ID, NOW)).toEqual(backup);
  } finally {
    restored.close();
  }
});
