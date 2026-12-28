import { readdirSync, readFileSync } from "node:fs";
import init, { type Database } from "sql.js";
import { expect, it } from "vitest";
import { FAMILIES, ORCHARD, readFamily } from "../src/shared/enums";
import { noteFamily } from "../src/shared/note-families";

const MIGRATION = "0028_move_to_ten_families.sql";
const text = readFileSync(`migrations/${MIGRATION}`, "utf8");

/** The 32 moves the owner approved. */
const MOVES: [was: string, now: string, names: string[]][] = [
  ["green", "pink", ["Dandelion"]],
  ["yellow", "pink", ["Rose lemonade"]],
  ["orange", "red", ["Fuji apple", "Honeycrisp apple", "Pink lady apple", "Red apple", "Apple juice"]],
  ["purple", "red", ["Goji"]],
  ["yellow", "red", ["Strawberry lemonade"]],
  ["tropical", "red", ["Watermelon", "Tree tomato"]],
  [
    "orange",
    "stone",
    [
      "Apricot",
      "Apricot danish",
      "Canned peaches",
      "Georgia fuzzy",
      "Nectarine",
      "Peach",
      "Peach ice cream",
      "Peach jam",
      "Peach rings",
      "Peach syrup",
      "Stone fruit",
      "White peach",
      "Yellow peach",
    ],
  ],
  ["orange", "green_fruit", ["Green apple", "Poached pear", "Green grape", "White grape", "Chasselas"]],
  ["purple", "green_fruit", ["Gooseberry"]],
  ["tropical", "green_fruit", ["Green kiwi", "Honeydew"]],
];
const moves = MOVES.flatMap(([was, now, names]) => names.map((name) => ({ name, was, now })));
const STAYS: Record<string, string | null> = {
  Plum: "purple",
  Cherry: "red",
  Mango: "tropical",
  Lemon: "yellow",
  "Black tea": "green",
  Rose: "pink",
  Honey: "sweet",
  Almonds: "brown",
  Mystery: null,
};
/** Other people's Orchard fruit, which isn't on the list. */
const UNLISTED: Record<string, string | null> = {
  Mandarin: "yellow",
  Pineapple: "tropical",
  "Asian pear": "green_fruit",
  "peach COBBLER": "stone",
  Apple: "red",
  Persimmon: null,
  "Something else": null,
};

const rows = (sql: Database, query: string) => sql.exec(query)[0]?.values ?? [];
const families = (sql: Database, user: number) =>
  Object.fromEntries(
    rows(sql, `SELECT name, family FROM tags WHERE kind = 'tasting_note' AND user_id = ${user}`) as [
      string,
      string | null,
    ][],
  );

async function before() {
  const sql = new (await init()).Database();
  sql.run("PRAGMA foreign_keys = ON");
  for (const f of readdirSync("migrations")
    .filter((f) => f.endsWith(".sql") && f < MIGRATION)
    .sort())
    sql.run(readFileSync(`migrations/${f}`, "utf8"));
  sql.run(
    "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (2, 'b@example.com', X'02', '', '')",
  );
  const add = (user: number, name: string, family: string | null) =>
    sql.run("INSERT INTO tags (user_id, kind, name, family) VALUES (?, 'tasting_note', ?, ?)", [user, name, family]);
  for (const user of [1, 2]) {
    for (const { name, was } of moves) add(user, name, was);
    for (const [name, family] of Object.entries(STAYS)) add(user, name, family);
    sql.run("INSERT INTO tags (user_id, kind, name) VALUES (?, 'processing', 'Peach')", [user]);
  }
  for (const name of Object.keys(UNLISTED)) add(2, name, "orange");
  for (const user of [1, 2]) {
    sql.run("INSERT INTO bags (user_id, name) VALUES (?, 'Bag')", [user]);
    sql.run(
      "INSERT INTO bag_tags (user_id, bag_id, tag_id, position) SELECT user_id, (SELECT max(id) FROM bags), id, id FROM tags WHERE user_id = ?",
      [user],
    );
  }
  return sql;
}

it("covers 32 notes, each going where a new one would", () => {
  expect(new Set(moves.map((m) => m.name)).size).toBe(32);
  for (const { name, now } of moves) expect(noteFamily(name), name).toBe(now);
});

it.each<[string, Record<string, string | null>]>([
  ["all 32 of the owner's notes", {}],
  [
    "the owner's notes, except the ones changed by hand",
    { Peach: "red", Watermelon: "yellow", "Red apple": null, Goji: "brown" },
  ],
])("moves %s", async (_, byHand) => {
  const sql = await before();
  for (const [name, family] of Object.entries(byHand))
    sql.run("UPDATE tags SET family = ? WHERE user_id = 1 AND name = ? AND kind = 'tasting_note'", [family, name]);
  const links = rows(sql, "SELECT * FROM bag_tags ORDER BY rowid");
  const others = rows(sql, "SELECT id, name, kind, user_id FROM tags ORDER BY id");
  // Running it twice changes nothing more.
  for (let i = 0; i < 2; i++) {
    sql.run(text);
    expect(families(sql, 1)).toEqual({ ...Object.fromEntries(moves.map((m) => [m.name, m.now])), ...STAYS, ...byHand });
    expect(rows(sql, "SELECT * FROM bag_tags ORDER BY rowid")).toEqual(links);
    expect(rows(sql, "SELECT id, name, kind, user_id FROM tags ORDER BY id")).toEqual(others);
    expect(rows(sql, "SELECT count(*) FROM tags WHERE kind = 'processing' AND family IS NOT NULL")).toEqual([[0]]);
  }
  sql.close();
});

it("only splits up Orchard fruit for anyone else, and leaves nothing in it", async () => {
  const sql = await before();
  sql.run(text);
  const kept = moves.map((m) => [m.name, m.was === "orange" ? m.now : m.was]);
  expect(families(sql, 2)).toEqual({ ...Object.fromEntries(kept), ...STAYS, ...UNLISTED });
  expect(
    rows(sql, `SELECT count(*) FROM tags WHERE family NOT IN (${FAMILIES.map((f) => `'${f}'`).join(", ")})`),
  ).toEqual([[0]]);
  sql.close();
});

it("saves what the app already shows, so no color changes when it runs", async () => {
  const sql = await before();
  const names = [...ORCHARD.flatMap(([, parts]) => parts), ...Object.keys(UNLISTED), ...moves.map((m) => m.name)];
  sql.run("DELETE FROM bag_tags");
  sql.run("DELETE FROM tags");
  for (const name of new Set(names.map((n) => n.toLowerCase())))
    sql.run("INSERT INTO tags (user_id, kind, name, family) VALUES (2, 'tasting_note', ?, 'orange')", [name]);
  sql.run(text);
  for (const [name, family] of Object.entries(families(sql, 2))) expect(family, name).toBe(readFamily("orange", name));
  sql.close();
});
