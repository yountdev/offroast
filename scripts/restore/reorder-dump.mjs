// D1 exports list tables in creation order, so rows can load before the tables they reference exist.
// Usage: node scripts/restore/reorder-dump.mjs dump.sql > restore.sql
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { remindToDelete } from "./reminder.mjs";

export function splitStatements(sql) {
  const statements = [];
  let start = 0;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "'" || c === '"' || c === "`") {
      i = sql.indexOf(c, i + 1);
      if (i < 0) throw new Error("Unterminated string in the dump");
    } else if (c === "-" && sql[i + 1] === "-") {
      i = sql.indexOf("\n", i);
      if (i < 0) break;
    } else if (c === "/" && sql[i + 1] === "*") {
      i = sql.indexOf("*/", i + 2) + 1;
      if (i < 1) throw new Error("Unterminated comment in the dump");
    } else if (c === ";") {
      const text = sql.slice(start, i + 1).trim();
      if (!/^CREATE TRIGGER/i.test(text) || /\bEND\s*;$/i.test(text)) {
        statements.push(text);
        start = i + 1;
      }
    }
    i += 1;
  }
  if (sql.slice(start).trim()) throw new Error("The dump ends in the middle of a statement");
  return statements;
}

const insertedTable = (statement) => /^INSERT INTO "?([^"\s(]+)/i.exec(statement)?.[1];

export function reorderDump(sql) {
  const statements = splitStatements(sql);
  const groups = { pragmas: [], tables: [], rows: [], sequence: [], rest: [] };
  const parents = new Map();
  for (const s of statements) {
    if (/^PRAGMA/i.test(s)) groups.pragmas.push(s);
    else if (/^CREATE TABLE/i.test(s)) {
      groups.tables.push(s);
      const name = /^CREATE TABLE (?:IF NOT EXISTS )?"?([^"\s(]+)/i.exec(s)[1];
      parents.set(
        name,
        [...s.matchAll(/REFERENCES\s+"?([^"\s(]+)/gi)].map((m) => m[1]).filter((p) => p !== name),
      );
    } else if (/^DELETE FROM sqlite_sequence/i.test(s) || insertedTable(s) === "sqlite_sequence")
      groups.sequence.push(s);
    else if (insertedTable(s)) groups.rows.push(s);
    else groups.rest.push(s);
  }

  const order = [];
  const visit = (table, path = []) => {
    if (order.includes(table) || path.includes(table)) return;
    for (const parent of parents.get(table) ?? []) visit(parent, [...path, table]);
    order.push(table);
  };
  for (const table of parents.keys()) visit(table);

  const rows = order.flatMap((table) => groups.rows.filter((s) => insertedTable(s) === table));
  if (rows.length !== groups.rows.length) throw new Error("The dump has rows for a table it doesn't create");
  return [...groups.pragmas, ...groups.tables, ...rows, ...groups.sequence, ...groups.rest].join("\n") + "\n";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error("Usage: node scripts/restore/reorder-dump.mjs dump.sql > restore.sql");
  process.stdout.write(reorderDump(readFileSync(process.argv[2], "utf8")));
  remindToDelete(process.argv[2]);
}
