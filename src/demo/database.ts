import init, { type Database, type SqlJsStatic } from "sql.js";
import wasm from "sql.js/dist/sql-wasm.wasm?url";
import { localToday } from "../shared/dates";
import { adapter } from "./adapter";
import { REPLACED_IMAGES } from "./replaced-images";
import { initWithWasmModule } from "./wasm";

let compiledWasm: Promise<WebAssembly.Module | null> | undefined;

async function compileWasm(): Promise<WebAssembly.Module | null> {
  if (
    typeof window === "undefined" ||
    typeof location === "undefined" ||
    typeof WebAssembly === "undefined" ||
    typeof fetch === "undefined"
  ) {
    return null;
  }
  const url = new URL(wasm, location.href).href;
  try {
    const response = fetch(url);
    if (typeof WebAssembly.compileStreaming === "function") {
      try {
        return await WebAssembly.compileStreaming(response);
      } catch {
        // Fall back to ArrayBuffer compilation when streaming is unavailable or MIME type mismatches.
        const res = await response;
        if (!res.ok) return null;
        if (res.bodyUsed) {
          const retry = await fetch(url);
          if (!retry.ok) return null;
          return await WebAssembly.compile(await retry.arrayBuffer());
        }
        return await WebAssembly.compile(await res.arrayBuffer());
      }
    }
    const res = await response;
    if (!res.ok) return null;
    return await WebAssembly.compile(await res.arrayBuffer());
  } catch {
    return null;
  }
}

function getWasmModule(): Promise<WebAssembly.Module | null> {
  if (!compiledWasm) {
    compiledWasm = compileWasm().then((mod) => {
      if (!mod) compiledWasm = undefined;
      return mod;
    });
  }
  return compiledWasm;
}

// A new migration reseeds saved demos. Bump the number when only the sample data changes.
export const SNAPSHOT = `v8-${__DEMO_SCHEMA__}`;

async function storage() {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("offroast-demo", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("collection");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return db;
}

/** The saved demo, without starting one. It can be from an older release if the demo hasn't been opened since. */
export function readSnapshot() {
  return new Promise<Uint8Array | undefined>((resolve, reject) => {
    const req = indexedDB.open("offroast-demo", 1);
    // Only runs when there's no demo yet. Aborting leaves nothing behind.
    req.onupgradeneeded = () => req.transaction!.abort();
    req.onerror = () => (req.error?.name === "AbortError" ? resolve(undefined) : reject(req.error));
    req.onsuccess = () => {
      const db = req.result;
      const store = db.transaction("collection").objectStore("collection");
      const keys = store.getAllKeys();
      keys.onerror = () => reject(keys.error);
      keys.onsuccess = () => {
        const saved = keys.result.filter((key) => key !== "revision");
        const read = store.get(saved.includes(SNAPSHOT) ? SNAPSHOT : (saved[0] ?? SNAPSHOT));
        read.onsuccess = () => {
          db.close();
          resolve(read.result);
        };
        read.onerror = () => reject(read.error);
      };
    };
  });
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

function seedInWorker(today: string, wasmReady: Promise<WebAssembly.Module | null>) {
  return new Promise<Uint8Array>((resolve, reject) => {
    const worker = new Worker(new URL("./seed.worker.ts", import.meta.url), { type: "module" });
    let settled = false;
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      worker.terminate();
      reject(error);
    };
    worker.onmessage = ({ data }) => {
      if (settled) return;
      settled = true;
      worker.terminate();
      if (data) resolve(data);
      else reject(new Error("Could not seed demo"));
    };
    worker.onerror = (event) => {
      event.preventDefault();
      fail(event.error ?? new Error("Could not seed demo"));
    };
    void wasmReady.then(
      (module) => {
        if (settled) return;
        try {
          if (module) {
            worker.postMessage({ today, module });
          } else {
            const url = typeof location !== "undefined" ? new URL(wasm, location.href).href : wasm;
            worker.postMessage({ today, wasm: url });
          }
        } catch (error) {
          fail(error);
        }
      },
      (error) => fail(error),
    );
  });
}

async function fresh(sqlReady: Promise<SqlJsStatic>, wasmReady: Promise<WebAssembly.Module | null>, today: string) {
  if (typeof Worker !== "undefined") {
    try {
      return await seedInWorker(today, wasmReady);
    } catch {
      // Fall back when browser policy blocks workers.
    }
  }
  const [SQL, { populate }] = await Promise.all([sqlReady, import("./seed")]);
  const sql = new SQL.Database();
  try {
    populate(sql, today);
    return sql.export();
  } finally {
    sql.close();
  }
}

const IMAGE_TABLES = ["bags", "deleted_bags"] as const;
const REPLACED_IMAGE_KEYS = new Map(
  Object.entries(REPLACED_IMAGES).map(([from, to]) => [`images/bags/${from}.webp`, `images/bags/${to}.webp`]),
);

/** Points a saved demo at the current sample images. Returns whether anything changed. */
function updateImages(sql: Database) {
  const updates: [(typeof IMAGE_TABLES)[number], [string, string][]][] = [];
  for (const table of IMAGE_TABLES) {
    const rows = sql.exec(`SELECT DISTINCT image_key FROM ${table} WHERE image_key LIKE 'images/bags/%'`)[0]?.values;
    if (!rows) continue;
    const pairs: [string, string][] = [];
    for (const [value] of rows) {
      if (typeof value !== "string") continue;
      const next = REPLACED_IMAGE_KEYS.get(value);
      if (next) pairs.push([next, value]);
    }
    if (pairs.length > 0) updates.push([table, pairs]);
  }
  if (updates.length === 0) return false;

  let changed = 0;
  sql.run("BEGIN");
  try {
    for (const [table, pairs] of updates) {
      const stmt = sql.prepare(`UPDATE ${table} SET image_key = ? WHERE image_key = ?`);
      try {
        for (const pair of pairs) {
          stmt.run(pair);
          changed += sql.getRowsModified();
        }
      } finally {
        stmt.free();
      }
    }
    sql.run("COMMIT");
  } catch (error) {
    sql.run("ROLLBACK");
    throw error;
  }
  return changed > 0;
}

export async function open(onFresh?: () => void) {
  // Compile sql.js WASM once while IndexedDB opens and the saved demo is read.
  const wasmReady = getWasmModule();
  const sqlReady = wasmReady.then((module) => (module ? initWithWasmModule(module) : init({ locateFile: () => wasm })));
  // Prevent an unhandled rejection if IndexedDB throws before sqlReady is awaited.
  sqlReady.catch(() => {});
  const db = await storage();

  const tx = db.transaction("collection", "readwrite");
  const store = tx.objectStore("collection");
  const current = store.get("revision");
  const keys = store.getAllKeys();
  keys.onsuccess = () => {
    for (const key of keys.result) if (key !== SNAPSHOT && key !== "revision") store.delete(key);
  };
  const bytes = store.get(SNAPSHOT);
  await complete(tx);
  let revision = current.result as string | undefined;
  let snapshot = bytes.result as Uint8Array | undefined;
  let seededToday: string | undefined;

  if (!snapshot) {
    onFresh?.();
    const today = localToday();
    const seeded = await fresh(sqlReady, wasmReady, today);
    // Another tab may have saved its own copy while this one was seeding.
    const tx = db.transaction("collection", "readwrite");
    const store = tx.objectStore("collection");
    const latest = store.get(SNAPSHOT);
    const latestRevision = store.get("revision");
    latest.onsuccess = () => {
      if (!latest.result) store.put(seeded, SNAPSHOT);
    };
    await complete(tx);
    if (!latest.result) seededToday = today;
    snapshot = (latest.result as Uint8Array | undefined) ?? seeded;
    revision = latestRevision.result as string | undefined;
  }
  const SQL = await sqlReady;
  let sql = new SQL.Database(snapshot);
  if (!seededToday && updateImages(sql)) snapshot = sql.export();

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
      const bytes = await fresh(sqlReady, getWasmModule(), localToday());
      const next = new SQL.Database(bytes);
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
    seededToday,
    restart,
    get db() {
      return adapter(sql);
    },
    write,
    image({ image_key: key }: { image_key: string | null }) {
      if (!key) return null;
      if (key.startsWith("images/bags/")) return "/demo-bags/" + key.split("/").pop();
      const row = sql.exec("SELECT data,mime FROM photos WHERE key=?", [key])[0]?.values[0];
      return row
        ? URL.createObjectURL(new Blob([new Uint8Array(row[0] as Uint8Array)], { type: String(row[1]) }))
        : null;
    },
  };
}
