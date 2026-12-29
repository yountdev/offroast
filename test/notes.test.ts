import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import init from "sql.js";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { definitions } from "../src/actions/definitions";
import { adapter } from "../src/demo/adapter";
import { addedBags } from "../src/demo/added";
import { populate } from "../src/demo/seed";
import { OWNER_ID } from "../src/lib/auth/users";
import { dataContext } from "../src/lib/data-context";
import { changesSince } from "../src/lib/db/changes";
import { importDemoBags } from "../src/lib/db/demo-import";
import { asDbError } from "../src/lib/db/errors";
import { buildExport } from "../src/lib/db/export";
import { deleteBag, listDeletedBags, purgeDeletedBags } from "../src/lib/db/trash";
import { formatDateTime } from "../src/lib/ui";
import { demoBags } from "../src/shared/demo-bags";
import { MAX_NOTE } from "../src/shared/note";
import { loadHistory } from "../src/views/History";
import { localD1 } from "./helpers/d1";
import { backdateSyncRows } from "./helpers/timing";

const TODAY = "2026-12-10";
const NEW = 7;
const NOTE = "INSERT INTO bag_notes (user_id, bag_id, body) VALUES (?, ?, ?)";
let d1: Awaited<ReturnType<typeof localD1>>;
const db = () => d1.db;
const ctx = () => ({ ...dataContext({ DB: d1.db, BACKUPS: d1.bucket }, OWNER_ID), today: () => TODAY });

beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(async () => {
  await d1.reset();
  await db()
    .prepare(
      "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (?, 'new@example.com', X'07', '', '')",
    )
    .bind(NEW)
    .run();
});

const { bags, notes } = definitions;
const make = (name = "Grinch 267") => bags.create.handler(bags.create.input.parse({ name, roaster: "H&S" }), ctx());
const add = (bag_id: number, body: string) => notes.add.handler(notes.add.input.parse({ bag_id, body }), ctx());
const list = (bag_id: number) => notes.list.handler({ bag_id }, ctx());
const at = (id: number, time: string) =>
  db().prepare("UPDATE bag_notes SET created_at = ? WHERE id = ?").bind(time, id).run();

test("notes are listed newest first, and editing one keeps its time and place", async () => {
  const { id } = await make();
  const [first, second] = [await add(id, "Could be Kenyan"), await add(id, "Or Rwandan")];
  expect(Math.abs(Date.parse(first.created_at) - Date.now())).toBeLessThan(60_000);
  await at(first.id, "2026-12-01T09:00:00.000Z");
  await at(second.id, "2026-12-02T09:00:00.000Z");
  const edited = await notes.update.handler(notes.update.input.parse({ id: first.id, body: "It was Kenyan" }), ctx());
  expect(edited).toEqual({ id: first.id, bag_id: id, body: "It was Kenyan", created_at: "2026-12-01T09:00:00.000Z" });
  expect((await list(id)).map((n) => n.body)).toEqual(["Or Rwandan", "It was Kenyan"]);
  await notes.delete.handler({ id: second.id }, ctx());
  expect(await list(id)).toEqual([edited]);
  await expect(notes.delete.handler({ id: second.id }, ctx())).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(add(987654, "x")).rejects.toMatchObject({ code: "NOT_FOUND" });
});

test("text is kept as written, apart from outside spaces and characters nobody can see", async () => {
  const { id } = await make();
  const html = `<b>15g</b> in &amp; "250g" out\n\n\t<script>alert('x')</script>`;
  expect((await add(id, `  ${html.replaceAll("\n", "\r\n")}\u0000\u0007 \n`)).body).toBe(html);
  for (const body of ["", " \n\t ", "\u0000"])
    expect(notes.add.input.safeParse({ bag_id: id, body }).success).toBe(false);
  expect(notes.add.input.safeParse({ bag_id: id, body: "x".repeat(MAX_NOTE) }).success).toBe(true);
  expect(notes.add.input.safeParse({ bag_id: id, body: "x".repeat(MAX_NOTE + 1) }).error!.issues[0].message).toBe(
    "A note can be at most 5,000 characters.",
  );
  await expect(
    db()
      .prepare(NOTE)
      .bind(OWNER_ID, id, "x".repeat(MAX_NOTE + 1))
      .run(),
  ).rejects.toThrow("CHECK");
});

test("a bag full of the longest notes can still be deleted and restored", async () => {
  const { id } = await make();
  // Three bytes per character is the most UTF-8 needs for each one JavaScript counts.
  const longest = "豆".repeat(MAX_NOTE);
  for (let i = 0; i < 100; i += 20)
    await db().batch(Array.from({ length: 20 }, () => db().prepare(NOTE).bind(OWNER_ID, id, longest)));
  const refused = await add(id, "One more").catch(asDbError);
  expect(refused).toMatchObject({ code: "CONFLICT", message: "You've reached the limit of 100 notes on a bag." });
  const before = await list(id);
  await bags.delete.handler({ id }, ctx());
  await bags.restore.handler({ id: (await listDeletedBags(db(), OWNER_ID))[0].id }, ctx());
  const plain = (all: typeof before) => all.map(({ body, created_at }) => ({ body, created_at }));
  expect(plain(await list(id))).toEqual(plain(before));
}, 30_000);

test("a restored bag brings back its own notes with their times, not a newer bag's", async () => {
  const old = await make("Old");
  await at((await add(old.id, "First")).id, "2026-12-01T09:00:00.000Z");
  await at((await add(old.id, "Second")).id, "2026-12-01T09:00:00.000Z");
  await bags.delete.handler({ id: old.id }, ctx());
  expect(await db().prepare("SELECT count(*) AS n FROM bag_notes").first("n")).toBe(0);
  const newer = await make("Newer");
  expect(newer.id).toBe(old.id);
  await add(newer.id, "Newer note");
  await bags.restore.handler({ id: (await listDeletedBags(db(), OWNER_ID))[0].id }, ctx());
  const restored = (await bags.list.handler({}, ctx())).find((b) => b.name === "Old")!;
  expect((await list(restored.id)).map((n) => [n.body, n.created_at])).toEqual([
    ["Second", "2026-12-01T09:00:00.000Z"],
    ["First", "2026-12-01T09:00:00.000Z"],
  ]);
  expect((await list(newer.id)).map((n) => n.body)).toEqual(["Newer note"]);
});

test("clearing a deleted bag after 30 days clears its notes, and leaves newer ones", async () => {
  const [old, recent] = [await make("Old"), await make("Recent")];
  for (const { id } of [old, recent]) await add(id, "Juicy");
  await deleteBag(db(), OWNER_ID, old.id, Date.parse("2026-11-01"));
  await deleteBag(db(), OWNER_ID, recent.id, Date.parse("2026-12-01"));
  await purgeDeletedBags(db(), d1.bucket, Date.parse("2026-12-10"));
  expect(
    (
      await db()
        .prepare("SELECT b.bag ->> 'name' AS name FROM deleted_notes n JOIN deleted_bags b ON b.id = n.deleted_bag_id")
        .all()
    ).results,
  ).toEqual([{ name: "Recent" }]);
});

test("two deleted bags that had the same id each keep their own notes", async () => {
  for (const name of ["First", "Second"]) {
    const { id } = await make(name);
    await add(id, name);
    await bags.delete.handler({ id }, ctx());
  }
  const deleted = await listDeletedBags(db(), OWNER_ID);
  expect(
    new Set(
      (await db().prepare("SELECT bag_id FROM deleted_bags").all<{ bag_id: number }>()).results.map((r) => r.bag_id),
    ).size,
  ).toBe(1);
  for (const { id } of deleted) await bags.restore.handler({ id }, ctx());
  for (const bag of await bags.list.handler({}, ctx()))
    expect((await list(bag.id)).map((n) => n.body)).toEqual([bag.name]);
  expect(await db().prepare("SELECT count(*) AS n FROM deleted_notes").first("n")).toBe(0);
});

test("exports include notes for the bags in the file, and leave them out with the bags", async () => {
  const [kept, other] = [await make("Kept"), await make("Other")];
  const note = await add(kept.id, "Line one\nLine two");
  await add(other.id, "Not in the file");
  await bags.update.handler(bags.update.input.parse({ id: other.id, state: "empty" }), ctx());
  expect((await buildExport(db(), OWNER_ID)).bag_notes).toHaveLength(2);
  expect((await buildExport(db(), OWNER_ID, new Date(), { states: ["sealed"] })).bag_notes).toEqual([note]);
  expect(await buildExport(db(), OWNER_ID, new Date(), { sections: ["tags"] })).not.toHaveProperty("bag_notes");
});

test("sync sends new, edited and deleted notes", async () => {
  const { id } = await make();
  const [kept, gone] = [await add(id, "Kept"), await add(id, "Gone")];
  const { cursor, changes } = await changesSince(db(), OWNER_ID, null);
  expect(changes.bag_notes.map((n) => n.body)).toEqual(["Kept", "Gone"]);
  await backdateSyncRows(db(), ["bags", "bag_notes"]);
  await notes.update.handler({ id: kept.id, body: "Edited" }, ctx());
  await notes.delete.handler({ id: gone.id }, ctx());
  const next = await changesSince(db(), OWNER_ID, cursor);
  expect(next.changes.bag_notes).toMatchObject([
    { id: kept.id, bag_id: id, body: "Edited", created_at: kept.created_at },
  ]);
  expect(next.changes.bags).toEqual([]);
  expect(next.deleted).toMatchObject([{ table: "bag_notes", key: String(gone.id) }]);
});

test("search finds words in notes, whatever their case", async () => {
  const [bag] = [await make(), await make("Other")];
  await add(bag.id, "From the CAFÉ in Zürich, 100% arabica_x");
  const found = async (q: string) => [
    ...(await loadHistory(db(), OWNER_ID, TODAY, `?${new URLSearchParams({ q })}`)).inNotes,
  ];
  for (const q of ["café", "CAFÉ", "zürich", " the caf", "100%"]) expect(await found(q), q).toEqual([bag.id]);
  await db().prepare("DELETE FROM bag_notes").run();
  await add(bag.id, "École à Paris");
  for (const q of ["École à", "Paris"]) expect(await found(q), q).toEqual([bag.id]);
  for (const q of ["", "10%", "arabica-x", "tea"]) expect(await found(q), q).toEqual([]);
});

test("notes written in the demo come along, but not from the future", async () => {
  const SQL = await init();
  const sql = new SQL.Database();
  populate(sql, TODAY);
  const demo = adapter(sql);
  const input = bags.create.input.parse({ name: "Mine" });
  const mine = await bags.create.handler(input, { ...ctx(), db: demo });
  for (const body of ["One\ntwo", "Three"]) await notes.add.handler({ bag_id: mine.id, body }, { ...ctx(), db: demo });
  sql.run("UPDATE bag_notes SET created_at = '2026-12-01T09:00:00.000Z' WHERE body = 'Three'");
  sql.run("UPDATE bag_notes SET created_at = '2099-01-01T09:00:00.000Z' WHERE body = 'One\ntwo'");
  const send = () => demoBags.parse(JSON.parse(JSON.stringify(addedBags(sql).map(({ title: _, ...bag }) => bag))));
  const now = Date.parse("2026-12-10T12:00:00Z");
  const [{ id }] = await importDemoBags(db(), NEW, send(), now);
  const copied = await notes.list.handler({ bag_id: id }, { ...ctx(), userId: NEW });
  expect(copied.map((n) => [n.body, n.created_at])).toEqual([
    ["One\ntwo", "2026-12-10T12:00:00.000Z"],
    ["Three", "2026-12-01T09:00:00.000Z"],
  ]);
  // A demo saved before this release has no notes table.
  sql.run("DROP TABLE bag_notes");
  expect(send()[0].notes).toEqual([]);
  sql.close();
});

test("the demo's sample notes move with its dates", async () => {
  const SQL = await init();
  const sql = new SQL.Database();
  populate(sql, "2027-12-13");
  const days = (query: string) => sql.exec(query)[0].values.flat();
  expect(days("SELECT date(created_at) FROM bag_notes WHERE bag_id = 67 ORDER BY created_at")).toEqual([
    "2027-11-20",
    "2027-12-01",
    "2027-12-08",
  ]);
  expect(days("SELECT opened_on FROM bags WHERE id = 67")).toEqual(["2027-12-01"]);
  expect(days("SELECT DISTINCT bag_id FROM bag_notes ORDER BY bag_id")).toEqual([15, 36, 67]);
  sql.close();
});

test("the code from before notes still works after the migration", () => {
  const old = new DatabaseSync(":memory:");
  for (const file of readdirSync("migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort())
    old.exec(readFileSync(`migrations/${file}`, "utf8"));
  old.exec(
    "INSERT INTO bags (id, user_id, name) VALUES (1, 1, 'A'); INSERT INTO bag_notes (user_id, bag_id, body) VALUES (1, 1, 'x'); DELETE FROM bags WHERE user_id = 1 AND id = 1;",
  );
  expect(
    old
      .prepare(
        "SELECT (SELECT count(*) FROM bag_notes) AS notes, (SELECT count(*) FROM tombstones WHERE tbl = 'bag_notes') AS gone",
      )
      .get(),
  ).toEqual({ notes: 0, gone: 1 });
  old.close();
});

test("times show in the account's time zone", () => {
  const time = "2026-12-26T02:05:00.000Z";
  expect(formatDateTime(time, "America/New_York")).toBe("Dec 25, 2026, 9:05\u00a0PM");
  expect(formatDateTime(time, "Asia/Tokyo")).toBe("Dec 26, 2026, 11:05\u00a0AM");
  expect(formatDateTime("2026-07-01T04:30:00.000Z", "America/New_York")).toBe("Jul 1, 2026, 12:30\u00a0AM");
});
