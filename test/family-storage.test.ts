import { readdirSync, readFileSync } from "node:fs";
import init, { type Database } from "sql.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { backupToSql } from "../scripts/restore/backup-to-sql.mjs";
import { adapter } from "../src/demo/adapter";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag, getBag, listBags, updateBagForAction } from "../src/lib/db/bags";
import { changesSince } from "../src/lib/db/changes";
import { importDemoBags } from "../src/lib/db/demo-import";
import { buildExport } from "../src/lib/db/export";
import { familySql } from "../src/lib/db/family";
import { listOptions, mergeOption, undoMerge, updateOption } from "../src/lib/db/options";
import { loadStats } from "../src/views/Stats";
import { deleteBag, listDeletedBags, restoreBag } from "../src/lib/db/trash";
import { demoBags } from "../src/shared/demo-bags";
import { FAMILIES, ORCHARD, readFamily } from "../src/shared/enums";
import { noteFamily } from "../src/shared/note-families";
import { bagCreate, family, mergeUndo } from "../src/shared/schemas";
import { localD1 } from "./helpers/d1";

const TODAY = "2026-12-25";
const MIGRATION = "0025_note_families.sql";
const TEN = "0027_ten_families.sql";
/** The lines in a migration's comment for going back to older code. */
const goBack = (file = MIGRATION) => readFileSync(`migrations/${file}`, "utf8").match(/(?<=^-- {3})UPDATE .*;$/gm)!;

describe("Tea, Orchard fruit and unknown families in the app", () => {
  let d1: Awaited<ReturnType<typeof localD1>>;
  const db = () => d1.db;
  beforeAll(async () => {
    d1 = await localD1();
  }, 60_000);
  afterAll(() => d1?.dispose());
  beforeEach(() => d1.reset());

  const add = (tasting_notes: string[], fields: Record<string, unknown> = {}) =>
    createBag(db(), OWNER_ID, bagCreate.parse({ name: "Test bag", tasting_notes, ...fields }), TODAY);
  const store = (name: string, value: string | null) =>
    db().prepare("UPDATE tags SET family = ? WHERE name = ?").bind(value, name).run();
  const stored = (name: string) =>
    db().prepare("SELECT family FROM tags WHERE name = ?").bind(name).first<string | null>("family");

  it("reads every value the same way in SQL and in code", async () => {
    for (const value of [...FAMILIES, "blue", "teal", "", null]) {
      expect(
        await db()
          .prepare(`SELECT ${familySql("?1", "'Plain'")} AS f`)
          .bind(value)
          .first("f"),
        String(value),
      ).toBe(readFamily(value));
    }
    for (const name of [
      ...ORCHARD.flatMap(([, parts]) => parts),
      "PEACH jam",
      "Green Apple candy",
      "Watermelon",
      "Juicy",
      "It's",
      "",
    ]) {
      expect(
        await db()
          .prepare(`SELECT ${familySql("'orange'", "?1")} AS f`)
          .bind(name)
          .first("f"),
        name,
      ).toBe(readFamily("orange", name));
    }
  });

  it.each([
    ["Peach", "stone"],
    ["Apricot danish", "stone"],
    ["Georgia fuzzy", "stone"],
    ["Peach cobbler", "stone"],
    ["Apple", "red"],
    ["Pink lady apple", "red"],
    ["Apple juice", "red"],
    ["Green apple", "green_fruit"],
    ["Asian pear", "green_fruit"],
    ["White grape", "green_fruit"],
    ["Chasselas", "green_fruit"],
    ["Mango", "tropical"],
    ["Pineapple", "tropical"],
    ["Mandarin", "yellow"],
    ["Orange candy", "yellow"],
    ["Tree tomato", "red"],
    ["Persimmon", null],
    ["Juicy", null],
  ])("sorts %s, left in Orchard fruit, into %s", (name, now) => {
    expect(readFamily("orange", name)).toBe(now);
    if (name !== "Juicy") expect(noteFamily(name)).toBe(now);
  });

  it("shows a note still stored as Orchard fruit by its name everywhere, and saves a pick from an open tab the same way", async () => {
    const bag = await add(["Peach", "Pear", "Persimmon"]);
    for (const name of ["Peach", "Pear", "Persimmon"]) await store(name, "orange");
    const now = ["stone", "green_fruit", null];
    expect((await getBag(db(), OWNER_ID, bag.id, TODAY)).tasting_notes.map((t) => t.family)).toEqual(now);
    expect((await listOptions(db(), OWNER_ID)).tags.map((t) => t.family)).toEqual(expect.arrayContaining(now));
    const { families, unclassifiedNotes } = (await loadStats(db(), OWNER_ID, TODAY)).stats;
    expect(families.map((f) => f.family).sort()).toEqual(["green_fruit", "stone"]);
    expect(unclassifiedNotes.map((n) => n.name)).toEqual(["Persimmon"]);
    expect((await changesSince(db(), OWNER_ID, null)).changes.tags.map((t) => t.family)).toEqual(
      expect.arrayContaining(now),
    );
    await updateOption(db(), OWNER_ID, { table: "tags", id: bag.tasting_notes[0].id, family: family.parse("orange") });
    expect(await stored("Peach")).toBe("stone");
  });

  it("shows a note still stored as Tea in Tea & herbal everywhere, counted once per bag", async () => {
    const bag = await add(["Black tea", "Lemongrass", "Honey"]);
    await store("Black tea", "blue");
    expect((await getBag(db(), OWNER_ID, bag.id, TODAY)).tasting_notes.map((t) => t.family)).toEqual([
      "green",
      "green",
      "sweet",
    ]);
    expect((await listBags(db(), OWNER_ID, {}, TODAY))[0].tasting_notes[0].family).toBe("green");
    expect((await listOptions(db(), OWNER_ID)).tags.find((t) => t.name === "Black tea")!.family).toBe("green");
    const { families, unclassifiedNotes } = (await loadStats(db(), OWNER_ID, TODAY)).stats;
    expect(families.map((f) => [f.family, f.bags, f.notes.length])).toEqual([
      ["green", 1, 2],
      ["sweet", 1, 1],
    ]);
    expect(unclassifiedNotes).toEqual([]);
    const { changes } = await changesSince(db(), OWNER_ID, null);
    expect(changes.tags.map((t) => t.family).sort()).toEqual(["green", "green", "sweet"]);
  });

  it("keeps the stored value in exports, so a backup can undo the move from Tea", async () => {
    await add(["Black tea"]);
    await store("Black tea", "blue");
    expect((await buildExport(db(), OWNER_ID)).tags[0].family).toBe("blue");
  });

  it("saves Tea from an open tab as Tea & herbal, and refuses values nobody can pick", async () => {
    const bag = await add(["Petrichor"]);
    await updateOption(db(), OWNER_ID, { table: "tags", id: bag.tasting_notes[0].id, family: family.parse("blue") });
    expect(await stored("Petrichor")).toBe("green");
    expect(family.safeParse("teal").success).toBe(false);
  });

  it.each([
    ["blue", "green"],
    ["orange", null],
    ["teal", null],
    ["tropical", "tropical"],
    [null, null],
  ])("restores a deleted bag's note from %s to %s", async (was, now) => {
    const bag = await add(["Black tea"]);
    await deleteBag(db(), OWNER_ID, bag.id);
    await db().batch([
      db().prepare("DELETE FROM tags"),
      db().prepare("UPDATE deleted_bags SET bag = json_set(bag, '$.tags[0].family', ?)").bind(was),
    ]);
    await restoreBag(db(), OWNER_ID, (await listDeletedBags(db(), OWNER_ID))[0].id);
    expect(await stored("Black tea")).toBe(now);
  });

  it("clears the new families from deleted bags too when going back, however often it runs", async () => {
    const name = 'Odd "family":"sweet" name, \\"family\\":\\"tropical\\"';
    const back = () => db().batch(goBack().map((line) => db().prepare(line)));
    const bag = await add(["Honey", "Mango", "Jasmine", "Petrichor"], { name });
    const bodies = () =>
      db()
        .prepare("SELECT bag FROM deleted_bags")
        .first<string>("bag")
        .then((b) => JSON.parse(b!));
    await deleteBag(db(), OWNER_ID, bag.id);
    const was = await bodies();
    await back();
    const now = await bodies();
    expect(now.tags.map((t: { family: string | null }) => t.family)).toEqual(["brown", "orange", "pink", null]);
    expect({ ...now, tags: now.tags.map((t: object) => ({ ...t, family: 0 })) }).toEqual({
      ...was,
      tags: was.tags.map((t: object) => ({ ...t, family: 0 })),
    });
    await db().prepare("DELETE FROM tags").run();
    await restoreBag(db(), OWNER_ID, (await listDeletedBags(db(), OWNER_ID))[0].id);

    // Saved by the new code after the first run.
    await add(["Vanilla"]);
    await deleteBag(db(), OWNER_ID, (await add(["Papaya"])).id);
    await back();
    await back();
    const left = await db()
      .prepare(
        "SELECT (SELECT count(*) FROM tags WHERE family IN ('sweet', 'tropical')) + (SELECT count(*) FROM deleted_bags, json_each(bag, '$.tags') j WHERE j.value ->> 'family' IN ('sweet', 'tropical')) AS n",
      )
      .first("n");
    expect(left).toBe(0);
    expect(await Promise.all(["Honey", "Mango", "Jasmine", "Petrichor", "Vanilla", "Papaya"].map(stored))).toEqual([
      "brown",
      "orange",
      "pink",
      null,
      "brown",
      "orange",
    ]);
  });

  it("restores a deleted bag and undoes a merge with a note from Orchard fruit", async () => {
    const bag = await add(["Peach", "Rain"]);
    const [peach, rain] = bag.tasting_notes;
    const { undo } = await mergeOption(db(), OWNER_ID, { table: "tags", id: peach.id, into: rain.id });
    await undoMerge(db(), OWNER_ID, mergeUndo.parse({ ...undo, from: { ...undo.from, family: "orange" } }));
    expect(await stored("Peach")).toBe("stone");
    await store("Peach", "orange");
    await deleteBag(db(), OWNER_ID, bag.id);
    await db().prepare("DELETE FROM tags").run();
    await restoreBag(db(), OWNER_ID, (await listDeletedBags(db(), OWNER_ID))[0].id);
    expect(await stored("Peach")).toBe("stone");
  });

  it.each([
    ["blue", "green"],
    ["teal", null],
    ["sweet", "sweet"],
  ])("undoes a merge of a note from %s to %s", async (was, now) => {
    const [a, b] = (await add(["Petrichor", "Rain"])).tasting_notes;
    const { undo } = await mergeOption(db(), OWNER_ID, { table: "tags", id: a.id, into: b.id });
    await undoMerge(db(), OWNER_ID, mergeUndo.parse({ ...undo, from: { ...undo.from, family: was } }));
    expect(await stored("Petrichor")).toBe(now);
  });

  it("copies bags from a demo saved by another version", async () => {
    const tag = (name: string, value: string | null) => ({ kind: "tasting_note", name, family: value });
    const bags = demoBags.parse([
      {
        key: "1",
        name: "Mine",
        state: "sealed",
        opened_on: null,
        emptied_on: null,
        freezes: [],
        tags: [
          tag("Black tea", "blue"),
          tag("Rain", "teal"),
          tag("Honey", "brown"),
          tag("Plum", null),
          tag("Pear", "orange"),
        ],
      },
    ]);
    await importDemoBags(db(), OWNER_ID, bags);
    expect(await Promise.all(["Black tea", "Rain", "Honey", "Plum", "Pear"].map(stored))).toEqual([
      "green",
      null,
      "brown",
      null,
      "green_fruit",
    ]);
  });

  it("gives only new tasting notes a family", async () => {
    const bag = await add(["Mango", "Petrichor"], { processing: ["Honey"], varietals: ["Orange Bourbon"] });
    expect(bag.tasting_notes.map((t) => t.family)).toEqual(["tropical", null]);
    expect([...bag.processing, ...bag.varietals].map((t) => t.family)).toEqual([null, null]);

    // Chosen, cleared and renamed notes keep what they have.
    await updateOption(db(), OWNER_ID, { table: "tags", id: bag.tasting_notes[0].id, family: null });
    await updateOption(db(), OWNER_ID, { table: "tags", id: bag.tasting_notes[1].id, name: "Peach" });
    await add(["mango", "Peach"]);
    expect([await stored("Mango"), await stored("Peach")]).toEqual([null, null]);
    await store("Mango", "pink");
    await updateBagForAction(db(), OWNER_ID, { id: bag.id, tasting_notes: ["Mango", "Lime"] }, TODAY);
    expect([await stored("Mango"), await stored("Lime")]).toEqual(["pink", "yellow"]);
  });

  it("leaves other people's notes alone", async () => {
    await db()
      .prepare(
        "INSERT OR IGNORE INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (2, 'b@example.com', X'02', '', '')",
      )
      .run();
    await db().prepare("INSERT INTO tags (user_id, kind, name) VALUES (2, 'tasting_note', 'Mango')").run();
    await add(["Mango"]);
    expect((await db().prepare("SELECT user_id, family FROM tags ORDER BY user_id").all()).results).toEqual([
      { user_id: 1, family: "tropical" },
      { user_id: 2, family: null },
    ]);
  });
});

describe("the migration, on a made-up database", () => {
  const files = readdirSync("migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const run = (sql: Database, list: string[]) =>
    list.forEach((f) => {
      sql.run(readFileSync(`migrations/${f}`, "utf8"));
    });
  const rows = (sql: Database, query: string) => sql.exec(query)[0]?.values ?? [];
  const OLD = ["pink", "red", "orange", "yellow", "blue", "green", "purple", "brown"];

  async function beforeMigration(migration = MIGRATION) {
    const SQL = await init();
    const sql = new SQL.Database();
    sql.run("PRAGMA foreign_keys = ON");
    run(
      sql,
      files.filter((f) => f < migration),
    );
    sql.run(
      "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (2, 'b@example.com', X'02', '', '')",
    );
    for (const [user, base] of [
      [1, 0],
      [2, 100],
    ]) {
      OLD.forEach((f, i) => {
        sql.run("INSERT INTO tags (id, user_id, kind, name, family) VALUES (?, ?, 'tasting_note', ?, ?)", [
          base + i + 1,
          user,
          `Note ${f}`,
          f,
        ]);
      });
      sql.run(
        "INSERT INTO tags (id, user_id, kind, name) VALUES (?, ?, 'tasting_note', 'Blank'), (?, ?, 'processing', 'Washed')",
        [base + 9, user, base + 10, user],
      );
      sql.run("INSERT INTO bags (id, user_id, name) VALUES (?, ?, 'One'), (?, ?, 'Two')", [
        base + 1,
        user,
        base + 2,
        user,
      ]);
      // Not in id order, so losing the position would show.
      [7, 2, 5, 9].forEach((t, i) => {
        sql.run("INSERT INTO bag_tags (user_id, bag_id, tag_id, position) VALUES (?, ?, ?, ?)", [
          user,
          base + 1,
          base + t,
          i,
        ]);
      });
      sql.run("INSERT INTO bag_tags (user_id, bag_id, tag_id) VALUES (?, ?, ?)", [user, base + 2, base + 10]);
    }
    return sql;
  }
  const TAGS = "SELECT id, user_id, kind, name, family, changed_at FROM tags ORDER BY id";
  const LINKS = "SELECT rowid, user_id, bag_id, tag_id, position, changed_at FROM bag_tags ORDER BY rowid";
  const REST = "SELECT * FROM tombstones ORDER BY 1, 2, 3";
  const SCHEMA =
    "SELECT type, name, sql FROM sqlite_master WHERE NOT (type = 'table' AND name = 'tags') ORDER BY type, name";

  it.each([
    [MIGRATION, ["sweet", "tropical"]],
    [TEN, ["stone", "green_fruit", "orange"]],
  ])("%s changes no note, link, sync time, trigger or index", async (migration, added) => {
    const sql = await beforeMigration(migration);
    const was = [TAGS, LINKS, REST, SCHEMA].map((q) => rows(sql, q));
    run(sql, [migration]);
    expect([TAGS, LINKS, REST, SCHEMA].map((q) => rows(sql, q))).toEqual(was);
    expect(rows(sql, "PRAGMA foreign_key_check")).toEqual([]);
    expect(rows(sql, "PRAGMA integrity_check")).toEqual([["ok"]]);
    for (const f of added) sql.run("UPDATE tags SET family = ? WHERE id = 1", [f]);
    expect(() => sql.run("UPDATE tags SET family = 'teal' WHERE id = 1")).toThrow(/CHECK/);
    expect(() => sql.run("INSERT INTO bag_tags (user_id, bag_id, tag_id) VALUES (1, 1, 101)")).toThrow(
      /owner mismatch/,
    );
    expect(() => sql.run("INSERT INTO tags (user_id, kind, name) VALUES (1, 'tasting_note', 'note PINK')")).toThrow(
      /UNIQUE/,
    );
    sql.run("UPDATE tags SET changed_at = '2020' WHERE id = 3");
    sql.run("UPDATE tags SET family = 'red' WHERE id = 3");
    expect(rows(sql, "SELECT changed_at > '2026' FROM tags WHERE id = 3")).toEqual([[1]]);
    sql.close();
  });

  it("can go back to the old code with the note in its file, without a restore", async () => {
    const sql = await beforeMigration();
    run(sql, [MIGRATION]);
    sql.run("UPDATE tags SET family = 'sweet' WHERE id = 8");
    sql.run("UPDATE tags SET family = 'tropical' WHERE id = 1");
    const links = rows(sql, LINKS);
    for (const line of goBack()) sql.run(line);
    expect(rows(sql, "SELECT id, family FROM tags WHERE id IN (1, 8) ORDER BY id")).toEqual([
      [1, "orange"],
      [8, "brown"],
    ]);
    expect(rows(sql, `SELECT count(*) FROM tags WHERE family NOT IN (${OLD.map((f) => `'${f}'`)})`)).toEqual([[0]]);
    expect(rows(sql, LINKS)).toEqual(links);
    sql.close();
  });

  it("can go back from ten families too", async () => {
    const sql = await beforeMigration(TEN);
    run(sql, [TEN]);
    sql.run("UPDATE tags SET family = CASE id WHEN 1 THEN 'stone' ELSE 'green_fruit' END WHERE id IN (1, 8)");
    sql.run(
      `INSERT INTO deleted_bags (user_id, bag_id, bag, deleted_at) VALUES (1, 1, '{"tags":[{"family":"stone"},{"family":"green_fruit"},{"family":"pink"}]}', '')`,
    );
    for (const line of [...goBack(TEN), ...goBack(TEN)]) sql.run(line);
    expect(rows(sql, "SELECT id, family FROM tags WHERE id IN (1, 8) ORDER BY id")).toEqual([
      [1, "orange"],
      [8, "orange"],
    ]);
    expect(rows(sql, "SELECT bag FROM deleted_bags")).toEqual([
      ['{"tags":[{"family":"orange"},{"family":"orange"},{"family":"pink"}]}'],
    ]);
    sql.close();
  });

  it("restores an older JSON backup afterward, with Tea in Tea & herbal and Orchard fruit split up", async () => {
    const old = await beforeMigration();
    old.run(
      "INSERT INTO tags (id, user_id, kind, name, family) VALUES (11, 1, 'tasting_note', 'Peach', 'orange'), (12, 1, 'tasting_note', 'Red apple', 'orange')",
    );
    const backup = await buildExport(adapter(old), OWNER_ID);
    const SQL = await init();
    const sql = new SQL.Database();
    sql.run("PRAGMA foreign_keys = ON");
    run(sql, files);
    sql.run(backupToSql(backup));
    const restored = await buildExport(adapter(sql), OWNER_ID);
    expect(restored.tags).toEqual(backup.tags.map((t) => ({ ...t, family: readFamily(t.family, t.name) })));
    expect(restored.tags.filter((t) => ["Peach", "Red apple"].includes(t.name)).map((t) => t.family)).toEqual([
      "stone",
      "red",
    ]);
    expect(restored.bag_tags).toEqual(backup.bag_tags);
    old.close();
    sql.close();
  });

  it("brings an older copy of the whole database up to date", async () => {
    const old = await beforeMigration();
    const SQL = await init();
    const sql = new SQL.Database(old.export());
    const tags = "SELECT id, user_id, kind, name, family FROM tags ORDER BY id";
    run(
      sql,
      files.filter((f) => f >= MIGRATION),
    );
    expect(rows(sql, LINKS)).toEqual(rows(old, LINKS));
    expect(rows(sql, tags)).toEqual(
      rows(old, tags).map(([id, user, kind, name, f]) => [id, user, kind, name, readFamily(f, String(name))]),
    );
    old.close();
    sql.close();
  });
});
