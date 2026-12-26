import { readdirSync, readFileSync } from "node:fs";
import init, { type Database } from "sql.js";
import { expect, it } from "vitest";
import { noteFamily } from "../src/shared/note-families";

const MIGRATION = "0026_move_notes.sql";
const text = readFileSync(`migrations/${MIGRATION}`, "utf8");
const moves = [...text.matchAll(/^ {2}\('((?:[^']|'')+)', '(\w+)', '(\w+)'\)/gm)].map(([, name, was, now]) => ({ name: name.replaceAll("''", "'"), was, now }));
const rows = (sql: Database, query: string) => sql.exec(query)[0]?.values ?? [];

async function before() {
  const sql = new (await init()).Database();
  sql.run("PRAGMA foreign_keys = ON");
  for (const f of readdirSync("migrations").filter((f) => f.endsWith(".sql") && f < MIGRATION).sort()) sql.run(readFileSync(`migrations/${f}`, "utf8"));
  sql.run("INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (2, 'b@example.com', X'02', '', '')");
  for (const user of [1, 2]) {
    for (const { name, was } of moves) sql.run("INSERT INTO tags (user_id, kind, name, family) VALUES (?, 'tasting_note', ?, ?)", [user, name, was]);
    sql.run("INSERT INTO tags (user_id, kind, name, family) VALUES (?, 'tasting_note', 'Black tea', 'blue'), (?, 'tasting_note', 'Mystery', NULL), (?, 'tasting_note', 'Rose', 'pink')", [user, user, user]);
    sql.run("INSERT INTO tags (user_id, kind, name) VALUES (?, 'processing', 'Honey')", [user]);
    sql.run("INSERT INTO bags (user_id, name) VALUES (?, 'Bag')", [user]);
    sql.run("INSERT INTO bag_tags (user_id, bag_id, tag_id, position) SELECT user_id, (SELECT max(id) FROM bags), id, id FROM tags WHERE user_id = ?", [user]);
  }
  return sql;
}
const families = (sql: Database, user: number) => Object.fromEntries(rows(sql, `SELECT kind || ':' || name, family FROM tags WHERE user_id = ${user}`) as [string, string | null][]);

it("moves each listed note to the family a new one would get", () => {
  expect(moves.length).toBeGreaterThan(0);
  expect(new Set(moves.map((m) => m.name)).size).toBe(moves.length);
  for (const { name, was, now } of moves) {
    expect(noteFamily(name), name).toBe(now);
    expect(was, name).not.toBe(now);
  }
});

it("moves the owner's notes, skips changed ones, and only moves Tea for anyone else", async () => {
  const sql = await before();
  const [changed, cleared, ...rest] = moves;
  sql.run("UPDATE tags SET family = 'yellow' WHERE user_id = 1 AND name = ?", [changed.name]);
  sql.run("UPDATE tags SET family = NULL WHERE user_id = 1 AND name = ?", [cleared.name]);
  const links = rows(sql, "SELECT * FROM bag_tags ORDER BY rowid");
  const count = rows(sql, "SELECT count(*) FROM tags");
  const [mine, theirs] = [families(sql, 1), families(sql, 2)];
  const tea = { "tasting_note:Black tea": "green" };
  const moved = Object.fromEntries(rest.map((m) => [`tasting_note:${m.name}`, m.now]));

  // Running it twice changes nothing more.
  for (let i = 0; i < 2; i++) {
    sql.run(text);
    expect(families(sql, 1)).toEqual({ ...mine, ...moved, ...tea });
    expect(families(sql, 2)).toEqual({ ...theirs, ...tea });
    expect(rows(sql, "SELECT * FROM bag_tags ORDER BY rowid")).toEqual(links);
    expect(rows(sql, "SELECT count(*) FROM tags")).toEqual(count);
  }
  sql.close();
});
