import init, { type Database, type SqlValue } from "sql.js";
import wasm from "sql.js/dist/sql-wasm.wasm?url";
import seed from "./seed.sql?raw";
import { addDays, daysBetween, localToday } from "../shared/dates";

const migrations = import.meta.glob("../../migrations/*.sql", { query: "?raw", import: "default", eager: true }) as Record<
  string,
  string
>;

export function adapter(sql: Database): D1Database {
  function prepare(query: string, args: SqlValue[] = []) {
    function execute() {
      const stmt = sql.prepare(query, args);
      const results = [];
      try {
        while (stmt.step()) results.push(stmt.getAsObject());
      } finally {
        stmt.free();
      }
      const changes = sql.getRowsModified();
      const last_row_id = sql.exec("SELECT last_insert_rowid()")[0].values[0][0];
      return { results, success: true, meta: { changes, last_row_id } };
    }
    return {
      bind: (...values: SqlValue[]) => prepare(query, values),
      execute,
      run: async () => execute(),
      all: async () => execute(),
      first: async () => execute().results[0] ?? null,
    };
  }
  return {
    prepare,
    async batch(statements: ReturnType<typeof prepare>[]) {
      sql.run("SAVEPOINT batch");
      try {
        return statements.map((s) => s.execute());
      } catch (error) {
        sql.run("ROLLBACK TO batch");
        throw error;
      } finally {
        sql.run("RELEASE batch");
      }
    },
  } as unknown as D1Database;
}

export function populate(sql: Database, today: string) {
  for (const key of Object.keys(migrations).sort()) sql.run(migrations[key]);
  const shift = daysBetween("2026-12-13", today);
  sql.run(seed.replace(/'([0-9]{4}-[0-9]{2}-[0-9]{2})\b/g, (_, date) => "'" + addDays(date, shift)));
  sql.run("CREATE TABLE photos (key TEXT PRIMARY KEY, data BLOB, mime TEXT)");
}

async function storage() {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("offroast-demo", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("collection");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return (value?: Uint8Array | null) =>
    new Promise<Uint8Array | undefined>((resolve, reject) => {
      const tx = db.transaction("collection", value === undefined ? "readonly" : "readwrite");
      const store = tx.objectStore("collection");
      const request = value === undefined ? store.get("v1") : value === null ? store.clear() : store.put(value, "v1");
      tx.oncomplete = () => resolve(request.result as Uint8Array | undefined);
      tx.onabort = () => reject(tx.error);
    });
}

export async function reset() {
  const save = await storage();
  await save(null);
}
export async function open() {
  const SQL = await init({ locateFile: () => wasm });
  const save = await storage();
  let snapshot = await save();
  let sql = new SQL.Database(snapshot);
  if (!snapshot) {
    populate(sql, localToday());
    snapshot = sql.export();
    await save(snapshot);
  }
  sql.run("PRAGMA foreign_keys=ON");
  let queue = Promise.resolve();
  function write<T>(work: (db: D1Database) => Promise<T>) {
    const result = queue.then(async () => {
      try {
        const data = await work(adapter(sql));
        const next = sql.export();
        await save(next);
        snapshot = next;
        return data;
      } catch (error) {
        sql.close();
        sql = new SQL.Database(snapshot);
        throw error;
      } finally {
        sql.run("PRAGMA foreign_keys=ON");
      }
    });
    queue = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  async function restart() {
    await queue;
    const next = new SQL.Database();
    populate(next, localToday());
    const bytes = next.export();
    await save(bytes);
    sql.close();
    sql = next;
    snapshot = bytes;
    sql.run("PRAGMA foreign_keys=ON");
  }
  return {
    restart,
    get db() {
      return adapter(sql);
    },
    write,
    image({ image_key: key }: { image_key: string | null }) {
      if (!key) return null;
      if (key.startsWith("images/bags/")) return "/demo-bags/" + key.split("/").pop();
      const row = sql.exec("SELECT data,mime FROM photos WHERE key=?", [key])[0]?.values[0];
      return row ? URL.createObjectURL(new Blob([new Uint8Array(row[0] as Uint8Array)], { type: String(row[1]) })) : null;
    },
  };
}
