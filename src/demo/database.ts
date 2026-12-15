import init, { type Database, type SqlValue } from "sql.js";
import wasm from "sql.js/dist/sql-wasm.wasm?url";
import seed from "./seed.sql?raw";
import pricing from "./pricing.sql?raw";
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
  const shifted = (text: string) => text.replace(/'([0-9]{4}-[0-9]{2}-[0-9]{2})\b/g, (_, date) => "'" + addDays(date, shift));
  sql.run(shifted(seed));
  sql.run(shifted(pricing));
  sql.run("CREATE TABLE photos (key TEXT PRIMARY KEY, data BLOB, mime TEXT)");
}

const SNAPSHOT = "v6";

async function storage() {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("offroast-demo", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("collection");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return db;
}

export class StaleDemoError extends Error {
  constructor() {
    super("Demo changed in another tab. Reload before saving.");
  }
}

function complete(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new StaleDemoError());
  });
}

export async function reset() {
  const db = await storage();
  const tx = db.transaction("collection", "readwrite");
  const store = tx.objectStore("collection");
  store.clear();
  store.put(crypto.randomUUID(), "revision");
  db.close();
  await complete(tx);
}

export async function open() {
  const SQL = await init({ locateFile: () => wasm });
  const db = await storage();
  function fresh() {
    const sql = new SQL.Database();
    populate(sql, localToday());
    return sql;
  }

  const tx = db.transaction("collection", "readwrite");
  const store = tx.objectStore("collection");
  const current = store.get("revision");
  for (const old of ["v1", "v2", "v3", "v4", "v5"]) store.delete(old);
  const bytes = store.get(SNAPSHOT);
  let seeded: Uint8Array | undefined;
  bytes.onsuccess = () => {
    if (bytes.result) return;
    const initial = fresh();
    seeded = initial.export();
    store.put(seeded, SNAPSHOT);
    initial.close();
  };
  await complete(tx);
  let revision = current.result as string | undefined;
  let snapshot: Uint8Array = bytes.result ?? seeded;
  let sql = new SQL.Database(snapshot);

  async function save(value: Uint8Array, resetting = false) {
    const tx = db.transaction("collection", "readwrite");
    const store = tx.objectStore("collection");
    const next = crypto.randomUUID();
    const check = store.get("revision");
    check.onsuccess = () => {
      if (!resetting && check.result !== revision) return tx.abort();
      store.put(value, SNAPSHOT);
      store.put(next, "revision");
    };
    await complete(tx);
    revision = next;
  }
  sql.run("PRAGMA foreign_keys=ON");
  let queue = Promise.resolve();
  function enqueue<T>(work: () => Promise<T>) {
    const result = queue.then(work);
    queue = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  function write<T>(work: (db: D1Database) => Promise<T>) {
    return enqueue(async () => {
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
  }
  function restart() {
    return enqueue(async () => {
      const next = fresh();
      const bytes = next.export();
      try {
        await save(bytes, true);
      } catch (error) {
        next.close();
        throw error;
      }
      sql.close();
      sql = next;
      snapshot = bytes;
      sql.run("PRAGMA foreign_keys=ON");
    });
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
