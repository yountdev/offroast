import type { APIContext, MiddlewareNext } from "astro";
import { env, withEnv } from "cloudflare:workers";
import type { Database, SqlJsStatic } from "sql.js";
import init from "sql.js/dist/sql-wasm-browser.js";
import wasm from "sql.js/dist/sql-wasm-browser.wasm";
import { adapter } from "../demo/adapter";
import { populate } from "../demo/seed";
import { HOME_TIME_ZONE, todayIn } from "../shared/dates";
import { signedInRewritePath } from "../shared/public-routes";
import { OWNER_ID } from "./auth/users";
import { DAY, iso } from "./auth/time";
import { plainPage } from "./plain-page";
import { PREVIEW_NOTE } from "./preview";

const SESSION = "preview";
/** With MAX_PAGES and SQLite's own cache, eight full copies stay around 40 MB. The app needs the rest of a Worker's 128 MB. */
export const MAX_COPIES = 8;
const MAX_PAGES = 512;
/** Cloudflare can drop a request without finishing it, so a copy stops counting as in use after this long. */
const IN_USE_MS = 30_000;

interface Copy {
  sql: Database;
  today: string;
  requests: number;
  usedAt: number;
}

let seed: { today: string; SQL: SqlJsStatic; bytes: Uint8Array } | undefined;
const copies = new Map<string, Copy>();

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
    sql.run(
      "INSERT INTO sessions (id_hash, user_id, method, created_at, expires_at, kind, label) VALUES (?, ?, 'email', ?, ?, 'cookie', 'Sample browser')",
      [SESSION, OWNER_ID, iso(now), iso(now + 30 * DAY)],
    );
    return sql.export();
  } finally {
    sql.close();
  }
}

const inUse = (copy: Copy) => copy.requests > 0 && Date.now() - copy.usedAt < IN_USE_MS;

function drop(visitor: string, copy: Copy) {
  copies.delete(visitor);
  copy.sql.close();
}

/**
 * Gives each visitor their own bags, so nobody sees what a stranger typed. At the limit, the one unused longest goes first.
 * Null means every copy is in use. Call `release` when the request is done with it.
 */
async function takeCopy(visitor: string, today: string) {
  if (seed?.today !== today) {
    const SQL = seed?.SQL ?? (await loadSql());
    // Another request may have finished first.
    if (seed?.today !== today) seed = { today, SQL, bytes: sampleBags(SQL, today) };
  }
  let copy = copies.get(visitor);
  if (copy && copy.today !== today && !inUse(copy)) {
    drop(visitor, copy);
    copy = undefined;
  }
  if (!copy) {
    if (copies.size >= MAX_COPIES) {
      const unused = [...copies].find(([, other]) => !inUse(other));
      if (!unused) return null;
      drop(...unused);
    }
    copy = { sql: new seed!.SQL.Database(seed!.bytes), today, requests: 0, usedAt: 0 };
    copy.sql.run(`PRAGMA foreign_keys=ON; PRAGMA max_page_count=${MAX_PAGES}`);
  }
  // Last in the map is the most recently used.
  copies.delete(visitor);
  copies.set(visitor, copy);
  copy.requests++;
  copy.usedAt = Date.now();
  const taken = copy;
  return { DB: adapter(copy.sql), release: () => void taken.requests-- };
}

/** The sample photos are static files. There's nowhere to save new ones. */
const samplePhotos = (origin: string) => ({
  async get(key: string) {
    const photo = await env.ASSETS.fetch(new URL(`/demo-bags/${key.split("/").pop()}`, origin));
    return photo.ok
      ? { body: photo.body, httpMetadata: { contentType: "image/webp" }, httpEtag: photo.headers.get("ETag") ?? "" }
      : null;
  },
  async delete() {},
});

/** Runs a request as the sample member, with the in-memory database in place of the real one. */
export async function asSampleMember(context: APIContext, next: MiddlewareNext, visitor: string): Promise<Response> {
  const copy = await takeCopy(visitor, todayIn(HOME_TIME_ZONE));
  if (!copy) {
    const page = plainPage(
      "This preview is busy",
      "<p>Too many people are using it right now. Try again in a minute.</p>",
      PREVIEW_NOTE,
    );
    return new Response(page, {
      status: 503,
      headers: { "Content-Type": "text/html; charset=utf-8", "Retry-After": "30" },
    });
  }
  const { DB, release } = copy;
  try {
    const timeZone = (await DB.prepare("SELECT time_zone FROM users WHERE id = ?")
      .bind(OWNER_ID)
      .first<string>("time_zone"))!;
    const now = Date.now();
    // Always just signed in, since exporting needs a recent sign-in.
    context.locals.session = {
      idHash: SESSION,
      userId: OWNER_ID,
      timeZone,
      method: "email",
      createdAt: iso(now),
      expiresAt: iso(now + 30 * DAY),
    };
    const path = context.url.pathname.replace(/\/+$/, "") || "/";
    const rewrite = signedInRewritePath(path);
    const target = rewrite ? new URL(rewrite + context.url.search, context.url) : undefined;
    const response = (await withEnv({ ...env, DB, BACKUPS: samplePhotos(context.url.origin) }, () =>
      target ? next(target) : next(),
    )) as Response;
    // Pages keep reading the bags while they stream, so finish the page before letting go of them.
    return new Response(response.body && (await response.arrayBuffer()), response);
  } finally {
    release();
  }
}
