import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { createBearerSession, readBearerSession } from "../src/lib/auth/sessions";
import { OWNED as PURGED } from "../src/lib/auth/purged";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag, freezeBag, getBag, updateBagForAction } from "../src/lib/db/bags";
import { mergeOption, undoMerge } from "../src/lib/db/options";
import { createSubscription, updateOrder } from "../src/lib/db/pricing";
import { saveRestConfig, setRestEnabled } from "../src/lib/db/rest";
import { updateSettings } from "../src/lib/db/stats";
import { DEFAULT_REST_CONFIG } from "../src/shared/rest-window";
import { bagCreate } from "../src/shared/schemas";
import { localD1 } from "./helpers/d1";

const TODAY = "2026-12-10";
const OWNED = [
  "roasters",
  "origins",
  "sellers",
  "tags",
  "subscriptions",
  "orders",
  "bags",
  "freezes",
  "bag_tags",
  "settings",
  "notifications_sent",
];
const OTHER_ID = 2;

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
    .bind(OTHER_ID)
    .run();
});

const input = (over: Record<string, unknown>) => {
  const { today: _, ...bag } = bagCreate.parse({ name: "Chelbesa", ...over });
  return bag;
};
const unowned = async (table: string, userId: number) =>
  (await d1.db
    .prepare(`SELECT count(*) AS n FROM ${table} WHERE user_id IS NOT ?`)
    .bind(userId)
    .first<{ n: number }>())!.n;

test("every write sets the owner", async () => {
  const { db } = d1;
  await db.prepare("DELETE FROM settings").run();
  const { id: subscription } = await createSubscription(db, OTHER_ID, {
    seller: "Airworks",
    name: null,
    bags_per_box: 2,
    price_cents: 4000,
    shipping_cents: 0,
    tax_cents: 0,
    active: true,
  });
  const order = {
    kind: "new",
    seller: null,
    subscription_id: subscription,
    ordered_on: TODAY,
    shipping_cents: 0,
    tax_cents: 0,
    discount_cents: 0,
    total_cents: 4000,
  };
  const a = await createBag(
    db,
    OTHER_ID,
    input({ roaster: "Sey", origin: "Ethiopia", processing: ["Washed"], tasting_notes: ["Plum"], order }),
    TODAY,
  );
  const b = await createBag(
    db,
    OTHER_ID,
    input({ roaster: "Sey Coffee", frozen: true, tasting_notes: ["Plums"] }),
    TODAY,
  );
  await freezeBag(db, OTHER_ID, a.id, TODAY);
  await updateBagForAction(db, OTHER_ID, { id: b.id, origin: "Peru", varietals: ["Gesha"] }, TODAY);
  await updateOrder(db, OTHER_ID, { id: a.order_id!, seller: "Onyx", note: null });
  for (const merge of [
    { table: "tags" as const, id: b.tasting_notes[0].id, into: a.tasting_notes[0].id },
    { table: "roasters" as const, id: b.roaster!.id, into: a.roaster!.id },
  ])
    await undoMerge(db, OTHER_ID, (await mergeOption(db, OTHER_ID, merge)).undo);
  await updateSettings(db, OTHER_ID, { weekly_grams: 150 });
  await saveRestConfig(db, OTHER_ID, { windows: DEFAULT_REST_CONFIG.windows, decaf: DEFAULT_REST_CONFIG.decaf });
  await setRestEnabled(db, OTHER_ID, true);

  for (const table of OWNED.filter((t) => t !== "notifications_sent")) {
    expect((await db.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())!.n, table).toBeGreaterThan(
      0,
    );
    expect(await unowned(table, OTHER_ID), table).toBe(0);
  }
});

test("undoing a merge works after someone else got the old id", async () => {
  const { db } = d1;
  const a = await createBag(db, OTHER_ID, input({ roaster: "Sey", tasting_notes: ["Plum"] }), TODAY);
  const b = await createBag(db, OTHER_ID, input({ roaster: "Sey Coffee", tasting_notes: ["Plums"] }), TODAY);
  for (const [table, id, into] of [
    ["roasters", b.roaster!.id, a.roaster!.id],
    ["tags", b.tasting_notes[0].id, a.tasting_notes[0].id],
  ] as const) {
    const { undo } = await mergeOption(db, OTHER_ID, { table, id, into });
    await db
      .prepare(
        table === "tags"
          ? "INSERT INTO tags (id, user_id, kind, name) VALUES (?, ?, 'tasting_note', 'Taken')"
          : "INSERT INTO roasters (id, user_id, name) VALUES (?, ?, 'Taken')",
      )
      .bind(id, OWNER_ID)
      .run();
    await undoMerge(db, OTHER_ID, undo);
    expect(await db.prepare(`SELECT name FROM ${table} WHERE id = ?`).bind(id).first("name")).toBe("Taken");
  }
  const after = await getBag(db, OTHER_ID, b.id, TODAY);
  expect([after.roaster!.name, after.tasting_notes.map((t) => t.name)]).toEqual(["Sey Coffee", ["Plums"]]);
  expect((await getBag(db, OTHER_ID, a.id, TODAY)).tasting_notes.map((t) => t.name)).toEqual(["Plum"]);
});

test("the database refuses a row that points at another user's row", async () => {
  const { db } = d1;
  const mine = await createBag(db, OWNER_ID, input({ roaster: "Sey", tasting_notes: ["Plum"] }), TODAY);
  const theirs = await createBag(db, OTHER_ID, input({ name: "Other" }), TODAY);
  const attempts: [string, ...unknown[]][] = [
    ["INSERT INTO bags (user_id, name, roaster_id) VALUES (?, 'x', ?)", OTHER_ID, mine.roaster!.id],
    ["UPDATE bags SET roaster_id = ? WHERE id = ?", mine.roaster!.id, theirs.id],
    ["UPDATE bags SET user_id = ? WHERE id = ?", OTHER_ID, mine.id],
    ["INSERT INTO bag_tags (user_id, bag_id, tag_id) VALUES (?, ?, ?)", OTHER_ID, theirs.id, mine.tasting_notes[0].id],
    [
      "INSERT INTO freezes (user_id, bag_id, started_on, state_before) VALUES (?, ?, '2026-12-01', 'sealed')",
      OTHER_ID,
      mine.id,
    ],
    ["INSERT INTO bag_notes (user_id, bag_id, body) VALUES (?, ?, 'x')", OTHER_ID, mine.id],
    [
      "INSERT INTO notifications_sent (user_id, bag_id, kind, sent_on) VALUES (?, ?, 'ready', '2026-12-01')",
      OTHER_ID,
      mine.id,
    ],
  ];
  for (const [sql, ...params] of attempts)
    await expect(
      db
        .prepare(sql)
        .bind(...params)
        .run(),
      sql,
    ).rejects.toThrow("owner mismatch");
});

test("sessions carry their user, and one without a user is signed out", async () => {
  const { db } = d1;
  const { token } = await createBearerSession(db, OTHER_ID, "email", null);
  const request = new Request("https://coffee.example.com", { headers: { Authorization: `Bearer ${token}` } });
  expect((await readBearerSession(db, request))?.userId).toBe(OTHER_ID);
  await db.prepare("UPDATE sessions SET user_id = NULL").run();
  expect(await readBearerSession(db, request)).toBeNull();
});

test("the migrations give existing rows to the owner and still accept the old code's inserts", () => {
  const db = new DatabaseSync(":memory:");
  const files = readdirSync("migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const run = (list: string[]) =>
    list.forEach((f) => {
      db.exec(readFileSync(`migrations/${f}`, "utf8"));
    });
  const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  run(files.filter((f) => f < "0018"));
  const oldInserts = (n: number) =>
    db.exec(`
    INSERT INTO roasters (id, name) VALUES (${n}, 'R${n}');
    INSERT INTO sellers (id, name) VALUES (${n}, 'S${n}');
    INSERT INTO orders (id, seller_id, ordered_on, total_cents) VALUES (${n}, ${n}, '2026-12-01', 100);
    INSERT INTO tags (id, kind, name) VALUES (${n}, 'processing', 'T${n}');
    INSERT INTO bags (id, name, roaster_id, order_id) VALUES (${n}, 'B${n}', ${n}, ${n});
    INSERT INTO bag_tags (bag_id, tag_id) VALUES (${n}, ${n});
    INSERT INTO freezes (bag_id, started_on, state_before) VALUES (${n}, '2026-12-01', 'sealed');
    INSERT INTO sessions (id_hash, method, created_at, expires_at) VALUES ('s${n}', 'email', '', '');
    INSERT INTO passkeys (id, public_key, name, created_at) VALUES ('p${n}', X'00', 'Key', '');`);
  oldInserts(1);
  run(files.filter((f) => f >= "0018" && f < "0020"));

  for (const table of [...OWNED, "sessions", "passkeys"])
    expect(count(`SELECT count(*) AS n FROM ${table} WHERE user_id IS NOT 1`), table).toBe(0);
  expect(count("SELECT count(*) AS n FROM bags")).toBe(1);
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  // The owner's passkeys were created with this id.
  expect(count("SELECT count(*) AS n FROM users WHERE id = 1 AND webauthn_user_id = CAST('owner' AS BLOB)")).toBe(1);
  oldInserts(2);
  expect(count("SELECT count(*) AS n FROM bags WHERE user_id IS NULL")).toBe(1);

  // 0020 rebuilds the lookup tables. Nothing may be lost, and the stragglers get an owner.
  const links =
    "SELECT b.name, r.name AS roaster, s.name AS seller, t.name AS tag FROM bags b JOIN roasters r ON r.id = b.roaster_id JOIN orders o ON o.id = b.order_id JOIN sellers s ON s.id = o.seller_id JOIN bag_tags bt ON bt.bag_id = b.id JOIN tags t ON t.id = bt.tag_id ORDER BY b.id";
  const linked = db.prepare(links).all();
  expect(linked).toHaveLength(2);
  run(files.filter((f) => f >= "0020"));
  expect(db.prepare(links).all()).toEqual(linked);
  for (const table of OWNED) expect(count(`SELECT count(*) AS n FROM ${table} WHERE user_id IS NOT 1`), table).toBe(0);
  expect(count("SELECT count(*) AS n FROM tombstones")).toBe(0);
  expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(() => db.exec("INSERT INTO bags (name) VALUES ('x')")).toThrow("owner mismatch");
  db.close();
});

test("the owner's address in the migration is the placeholder", () => {
  const emails = readFileSync("migrations/0018_users.sql", "utf8").match(/[\w.+-]+@[\w.-]+/g);
  expect(emails).toEqual(["owner@example.com"]);
});

test("removing an account covers every table that doesn't empty itself", async () => {
  const { results } = await d1.db
    .prepare(
      "SELECT m.name FROM sqlite_master m, pragma_foreign_key_list(m.name) f WHERE m.type = 'table' AND f.\"table\" = 'users' AND f.\"from\" = 'user_id' AND f.on_delete <> 'CASCADE'",
    )
    .all<{ name: string }>();
  expect(results.map((r) => r.name)).toContain("bag_notes");
  expect(results.map((r) => r.name).filter((name) => !PURGED.includes(name))).toEqual([]);
});
