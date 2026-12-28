import { readdir, readFile } from "node:fs/promises";
import init from "sql.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag, getBag, listBags, updateBagForAction } from "../src/lib/db/bags";
import { changesSince } from "../src/lib/db/changes";
import { mergeOption, undoMerge, updateOption } from "../src/lib/db/options";
import { deleteBag, listDeletedBags, restoreBag } from "../src/lib/db/trash";
import { bagCreate, mergeUndo } from "../src/shared/schemas";
import { localD1 } from "./helpers/d1";
import { backdateSyncRows } from "./helpers/timing";

let d1: Awaited<ReturnType<typeof localD1>>;
const db = () => d1.db;
const TODAY = "2026-12-22";

beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(() => d1.reset());

const add = (tasting_notes: string[], fields: Record<string, unknown> = {}) =>
  createBag(db(), OWNER_ID, bagCreate.parse({ name: "Test bag", tasting_notes, ...fields }), TODAY);
const notes = async (id: number) => (await getBag(db(), OWNER_ID, id, TODAY)).tasting_notes.map((t) => t.name);

describe("tasting note order", () => {
  it("keeps the order entered, and leaves processing and varieties alphabetical", async () => {
    const bag = await add(["Plum", "Apple", "Jasmine"], {
      processing: ["Washed", "Anaerobic"],
      varietals: ["Typica", "Bourbon"],
    });
    const [listed] = await listBags(db(), OWNER_ID, {}, TODAY);
    for (const b of [bag, listed]) {
      expect([b.tasting_notes, b.processing, b.varietals].map((tags) => tags.map((t) => t.name))).toEqual([
        ["Plum", "Apple", "Jasmine"],
        ["Anaerobic", "Washed"],
        ["Bourbon", "Typica"],
      ]);
    }
  });

  it("saves and syncs a change of order alone", async () => {
    const bag = await add(["Plum", "Apple", "Jasmine"]);
    await backdateSyncRows(db(), ["bags", "bag_tags", "tags"]);
    const { cursor } = await changesSince(db(), OWNER_ID, null);
    await updateBagForAction(db(), OWNER_ID, { id: bag.id, tasting_notes: ["Jasmine", "Plum", "Apple"] }, TODAY);
    expect(await notes(bag.id)).toEqual(["Jasmine", "Plum", "Apple"]);
    const { changes, deleted } = await changesSince(db(), OWNER_ID, cursor);
    const name = new Map(bag.tasting_notes.map((t) => [t.id, t.name]));
    expect(Object.fromEntries(changes.bag_tags.map((r) => [name.get(r.tag_id as number), r.position]))).toEqual({
      Jasmine: 0,
      Plum: 1,
      Apple: 2,
    });
    expect(deleted).toEqual([]);
  });

  it("survives a rename, and deleting and restoring the bag", async () => {
    // Apple gets the lowest tag id, so an order by id would show.
    await add(["Apple"]);
    const bag = await add(["Plum", "Jasmine", "Apple"]);
    await updateOption(db(), OWNER_ID, { table: "tags", id: bag.tasting_notes[0].id, name: "Zesty plum" });
    await deleteBag(db(), OWNER_ID, bag.id);
    const [gone] = await listDeletedBags(db(), OWNER_ID);
    await restoreBag(db(), OWNER_ID, gone.id);
    expect(await notes(bag.id)).toEqual(["Zesty plum", "Jasmine", "Apple"]);
  });

  it("restores a bag deleted before notes had a position alphabetically", async () => {
    const bag = await add(["Plum", "Jasmine", "Apple"], { processing: ["Washed"] });
    await deleteBag(db(), OWNER_ID, bag.id);
    await db()
      .prepare(
        "UPDATE deleted_bags SET bag = json_set(bag, '$.tags', (SELECT json_group_array(json_remove(value, '$.position')) FROM json_each(bag, '$.tags')))",
      )
      .run();
    await db()
      .prepare(
        "UPDATE deleted_bags SET bag = json_set(bag, '$.tags', (SELECT json_group_array(json(value)) FROM json_each(bag, '$.tags')))",
      )
      .run();
    const [gone] = await listDeletedBags(db(), OWNER_ID);
    await restoreBag(db(), OWNER_ID, gone.id);
    expect(await notes(bag.id)).toEqual(["Apple", "Jasmine", "Plum"]);
  });

  it("merges two notes into the earlier place, and undo puts both back", async () => {
    const both = await add(["Plums", "Apple", "Plum", "Jasmine"]);
    const later = await add(["Plum", "Apple", "Plums"]);
    const one = await add(["Jasmine", "Plums", "Apple"]);
    const id = (name: string) => both.tasting_notes.find((t) => t.name === name)!.id;
    const { undo } = await mergeOption(db(), OWNER_ID, { table: "tags", id: id("Plums"), into: id("Plum") });
    expect(await Promise.all([both, later, one].map((b) => notes(b.id)))).toEqual([
      ["Plum", "Apple", "Jasmine"],
      ["Plum", "Apple"],
      ["Jasmine", "Plum", "Apple"],
    ]);
    await undoMerge(db(), OWNER_ID, mergeUndo.parse(JSON.parse(JSON.stringify(undo))));
    expect(await Promise.all([both, later, one].map((b) => notes(b.id)))).toEqual([
      ["Plums", "Apple", "Plum", "Jasmine"],
      ["Plum", "Apple", "Plums"],
      ["Jasmine", "Plums", "Apple"],
    ]);
  });

  it("merges and undoes notes that have no position", async () => {
    const add3 = () => add(["Plums", "Apple", "Plum"]);
    const [from, into, neither] = [await add3(), await add3(), await add3()];
    const id = (name: string) => from.tasting_notes.find((t) => t.name === name)!.id;
    const clear = (bag: number, ...tags: string[]) =>
      Promise.all(
        tags.map((t) =>
          db().prepare("UPDATE bag_tags SET position = NULL WHERE bag_id = ? AND tag_id = ?").bind(bag, id(t)).run(),
        ),
      );
    await clear(from.id, "Plums");
    await clear(into.id, "Plum");
    await clear(neither.id, "Plums", "Plum");
    const rows = async () =>
      (await db().prepare("SELECT bag_id, tag_id, position FROM bag_tags ORDER BY bag_id, tag_id").all()).results;
    const before = await rows();
    const { undo } = await mergeOption(db(), OWNER_ID, { table: "tags", id: id("Plums"), into: id("Plum") });
    expect(await Promise.all([from, into, neither].map((b) => notes(b.id)))).toEqual([
      ["Apple", "Plum"],
      ["Plum", "Apple"],
      ["Apple", "Plum"],
    ]);
    await undoMerge(db(), OWNER_ID, mergeUndo.parse(JSON.parse(JSON.stringify(undo))));
    expect(await rows()).toEqual(before);
  });

  it("ignores another account's bag in a forged undo", async () => {
    await db()
      .prepare(
        "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (77, 'other@example.com', randomblob(32), '2026-01-01', '2026-01-01')",
      )
      .run();
    const theirs = await createBag(
      db(),
      77,
      bagCreate.parse({ name: "Theirs", tasting_notes: ["Plum", "Apple"] }),
      TODAY,
    );
    const mine = await add(["Plums", "Plum"]);
    const rows = async () =>
      (await db().prepare("SELECT * FROM bag_tags WHERE bag_id = ? ORDER BY tag_id").bind(theirs.id).all()).results;
    const before = await rows();
    const { undo } = await mergeOption(db(), OWNER_ID, {
      table: "tags",
      id: mine.tasting_notes[0].id,
      into: mine.tasting_notes[1].id,
    });
    await undoMerge(
      db(),
      OWNER_ID,
      mergeUndo.parse({
        ...undo,
        bags: [theirs.id, mine.id],
        added: [theirs.id],
        positions: [
          [theirs.id, 0, 5],
          [mine.id, 0, 1],
        ],
      }),
    );
    expect(await rows()).toEqual(before);
    expect(await notes(mine.id)).toEqual(["Plums", "Plum"]);
  });

  it("still undoes a merge from a page loaded before the update", async () => {
    const bag = await add(["Plums", "Apple"]);
    const other = await add(["Plum"]);
    const { undo } = await mergeOption(db(), OWNER_ID, {
      table: "tags",
      id: bag.tasting_notes[0].id,
      into: other.tasting_notes[0].id,
    });
    const { positions: _, ...old } = undo;
    await undoMerge(db(), OWNER_ID, mergeUndo.parse(old));
    expect(await notes(bag.id)).toEqual(["Apple", "Plums"]);
  });
});

it("fills in the order from how existing notes were saved", async () => {
  const sql = new (await init()).Database();
  const files = (await readdir("migrations")).filter((f) => f.endsWith(".sql")).sort();
  const run = async (list: string[]) => {
    for (const f of list) sql.run(await readFile(`migrations/${f}`, "utf8"));
  };
  const link = (bag: number, tags: number[]) =>
    tags.forEach((t) => {
      sql.run(
        `INSERT INTO bag_tags (bag_id, tag_id${owned ? ", user_id" : ""}) VALUES (${bag}, ${t}${owned ? ", 1" : ""})`,
      );
    });
  let owned = false;
  await run(files.filter((f) => f < "0003"));
  sql.run(
    "INSERT INTO tags (id, kind, name) VALUES (1, 'tasting_note', 'Apple'), (2, 'tasting_note', 'Jasmine'), (3, 'tasting_note', 'Plum'), (4, 'processing', 'Washed')",
  );
  sql.run("INSERT INTO bags (id, name) VALUES (1, 'Untouched'), (2, 'Edited'), (3, 'New')");
  link(1, [4, 3, 1, 2]);
  link(2, [3, 2, 1]);
  await run(files.filter((f) => f > "0003" && f < "0023"));
  owned = true;
  sql.run("DELETE FROM bag_tags WHERE bag_id = 2");
  link(3, [2, 3]);
  link(2, [1, 3, 2]);

  sql.run("UPDATE bag_tags SET changed_at = '2026-01-01T00:00:00.000Z'");
  await run(files.filter((f) => f > "0023"));
  const rows = (bag: number) =>
    sql.exec(
      `SELECT t.name, bt.position FROM bag_tags bt JOIN tags t ON t.id = bt.tag_id WHERE bag_id = ${bag} ORDER BY bt.position`,
    )[0].values;
  expect(rows(1)).toEqual([
    ["Washed", null],
    ["Plum", 0],
    ["Apple", 1],
    ["Jasmine", 2],
  ]);
  expect(rows(2)).toEqual([
    ["Apple", 0],
    ["Plum", 1],
    ["Jasmine", 2],
  ]);
  expect(rows(3)).toEqual([
    ["Jasmine", 0],
    ["Plum", 1],
  ]);
  expect(
    sql.exec("SELECT count(*) FROM bag_tags WHERE position IS NOT NULL AND changed_at < '2026-02'")[0].values[0][0],
  ).toBe(0);
  // The old code can still add a note while the new code rolls out.
  link(3, [1]);
  expect(rows(3)).toContainEqual(["Apple", null]);
  sql.close();
});
