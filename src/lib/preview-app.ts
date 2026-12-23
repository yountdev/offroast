import type { APIContext, MiddlewareNext } from "astro";
import { env, withEnv } from "cloudflare:workers";
import type { Database, SqlJsStatic } from "sql.js";
import init from "sql.js/dist/sql-wasm-browser.js";
import wasm from "sql.js/dist/sql-wasm-browser.wasm";
import { adapter } from "../demo/adapter";
import { populate } from "../demo/seed";
import { HOME_TIME_ZONE, todayIn } from "../shared/dates";
import { OWNER_ID } from "./auth/users";
import { DAY, iso } from "./auth/time";

const SESSION = "preview";
/** Together these keep every copy well inside a Worker's 128 MB. */
export const MAX_COPIES = 16;
const MAX_PAGES = 512;

let seed: { today: string; SQL: SqlJsStatic; bytes: Uint8Array } | undefined;
const copies = new Map<string, Database>();

function loadSql() {
  // sql.js reads this as it starts, and Workers don't have it.
  Object.defineProperty(globalThis, "location", { value: { href: "https://preview.invalid/" }, configurable: true });
  try {
    return init({
      // Workers only run WebAssembly that was compiled at build time.
      instantiateWasm: (imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void) => {
        const instance = new WebAssembly.Instance(wasm, imports);
        done(instance);
        return instance.exports;
      },
    });
  } finally {
    Reflect.deleteProperty(globalThis, "location");
  }
}

/** The demo's bags, built from this pull request's own migrations. They last until Cloudflare restarts the preview. */
function sampleBags(SQL: SqlJsStatic, today: string) {
  const sql = new SQL.Database();
  try {
    populate(sql, today);
    const now = Date.now();
    sql.run("INSERT INTO sessions (id_hash, user_id, method, created_at, expires_at, kind, label) VALUES (?, ?, 'email', ?, ?, 'cookie', 'Sample browser')", [SESSION, OWNER_ID, iso(now), iso(now + 30 * DAY)]);
    return sql.export();
  } finally {
    sql.close();
  }
}

/** Gives each visitor their own bags, so nobody sees what a stranger typed. The one unused longest goes first. */
async function sampleDatabase(visitor: string, today: string) {
  if (seed?.today !== today) {
    const SQL = seed?.SQL ?? (await loadSql());
    // Another request may have finished first.
    if (seed?.today !== today) {
      for (const copy of copies.values()) copy.close();
      copies.clear();
      seed = { today, SQL, bytes: sampleBags(SQL, today) };
    }
  }
  let copy = copies.get(visitor);
  copies.delete(visitor);
  if (!copy) {
    if (copies.size >= MAX_COPIES) {
      const [oldest, unused] = copies.entries().next().value!;
      unused.close();
      copies.delete(oldest);
    }
    copy = new seed!.SQL.Database(seed!.bytes);
    copy.run(`PRAGMA foreign_keys=ON; PRAGMA max_page_count=${MAX_PAGES}`);
  }
  copies.set(visitor, copy);
  return adapter(copy);
}

/** The sample photos are static files. There's nowhere to save new ones. */
const samplePhotos = (origin: string) => ({
  async get(key: string) {
    const photo = await env.ASSETS.fetch(new URL(`/demo-bags/${key.split("/").pop()}`, origin));
    return photo.ok ? { body: photo.body, httpMetadata: { contentType: "image/webp" }, httpEtag: photo.headers.get("ETag") ?? "" } : null;
  },
  async delete() {},
});

/** Runs a request as the sample member, with the in-memory database in place of the real one. */
export async function asSampleMember(context: APIContext, next: MiddlewareNext, visitor: string): Promise<Response> {
  const DB = await sampleDatabase(visitor, todayIn(HOME_TIME_ZONE));
  const timeZone = (await DB.prepare("SELECT time_zone FROM users WHERE id = ?").bind(OWNER_ID).first<string>("time_zone"))!;
  const now = Date.now();
  // Always just signed in, since exporting needs a recent sign-in.
  context.locals.session = { idHash: SESSION, userId: OWNER_ID, timeZone, method: "email", createdAt: iso(now), expiresAt: iso(now + 30 * DAY) };
  return withEnv({ ...env, DB, BACKUPS: samplePhotos(context.url.origin) }, () => next()) as Promise<Response>;
}
