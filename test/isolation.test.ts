import type { AstroCookies } from "astro";
import { afterAll, beforeAll, beforeEach, describe, expect, onTestFailed, test, vi } from "vitest";
import { definitions, type DataContext } from "../src/actions/definitions";
import { handleApi, type ApiEnv } from "../src/lib/api/v1";
import { sha256 } from "../src/lib/auth/crypto";
import { deletePasskey, listPasskeys, renamePasskey } from "../src/lib/auth/passkeys";
import { createBearerSession, createSession, SESSION_COOKIE } from "../src/lib/auth/sessions";
import { OWNER_ID } from "../src/lib/auth/users";
import { serveBagImageFast } from "../src/lib/bag-image-cache";
import { dataContext } from "../src/lib/data-context";
import { changesSince } from "../src/lib/db/changes";
import { buildExport, exportSummary } from "../src/lib/db/export";
import { readBagImage } from "../src/lib/scrape-image";
import { DEFAULT_REST_CONFIG } from "../src/shared/rest-window";
import { loadBoard } from "../src/views/Board";
import { loadDetail, loadEditBag } from "../src/views/Detail";
import { loadHistory } from "../src/views/History";
import { loadOrderPage, loadPrices } from "../src/views/Prices";
import { loadQueue } from "../src/views/Queue";
import { loadRewind } from "../src/views/Rewind";
import { loadStats } from "../src/views/Stats";
import { localD1 } from "./helpers/d1";

const TODAY = "2026-12-10";
const B = 2;
/** In every text field user A owns, so any leak shows up in the output. */
const SECRET = "Zanzibar";
/** User A's weekly_grams. The only four digits in a row in an ISO timestamp are its year, so this can't match one. */
const SECRET_GRAMS = 9973;
const TABLES = [
  "roasters",
  "origins",
  "sellers",
  "tags",
  "subscriptions",
  "orders",
  "bags",
  "freezes",
  "bag_notes",
  "bag_tags",
  "settings",
  "notifications_sent",
  "deleted_bags",
  "deleted_notes",
  "tombstones",
  "passkeys",
];

let d1: Awaited<ReturnType<typeof localD1>>;
let env: ApiEnv;
const as = (userId: number): DataContext => ({ ...dataContext(env, userId), today: () => TODAY });

beforeAll(async () => {
  d1 = await localD1();
  env = {
    DB: d1.db,
    BACKUPS: d1.bucket,
    ORIGIN: "https://coffee.example.com",
    RP_ID: "coffee.example.com",
  } as unknown as ApiEnv;
});
afterAll(() => d1.dispose());

interface Ids {
  bag: number;
  frozen: number;
  freeze: number;
  past: number;
  roaster: number;
  roaster2: number;
  origin: number;
  note: number;
  note2: number;
  written: number;
  order: number;
  subscription: number;
  spare: number;
  trashed: number;
}

const run = (userId: number, name: string, input?: unknown) => {
  const [group, key] = name.split(".");
  const def = (
    definitions as Record<
      string,
      Record<
        string,
        { input?: { parse(v: unknown): unknown }; handler(i: unknown, ctx: DataContext): Promise<unknown> }
      >
    >
  )[group][key];
  return def.handler(def.input?.parse(input), as(userId));
};

async function seed(userId: number, mark: string): Promise<Ids> {
  const go = <T>(name: string, input?: unknown) => run(userId, name, input) as Promise<T>;
  const sub = await go<{ id: number }>("pricing.createSubscription", {
    seller: "Airworks",
    name: mark,
    bags_per_box: 2,
    price_cents: 4000,
    shipping_cents: 0,
    tax_cents: 0,
    active: true,
  });
  const spare = await go<{ id: number }>("pricing.createSubscription", {
    seller: "Airworks",
    name: mark,
    bags_per_box: 1,
    price_cents: 1,
    shipping_cents: 0,
    tax_cents: 0,
    active: true,
  });
  const order = {
    kind: "new",
    seller: null,
    subscription_id: sub.id,
    ordered_on: "2026-12-01",
    shipping_cents: 0,
    tax_cents: 0,
    discount_cents: 0,
    total_cents: 4000,
  };
  type Made = {
    id: number;
    order_id: number;
    roaster: { id: number };
    origin: { id: number };
    tasting_notes: { id: number }[];
  };
  const text = {
    name: mark,
    region: mark,
    producer: mark,
    farm: mark,
    roast_date: "2026-11-01",
    processing: ["Washed"],
  };
  const bag = await go<Made>("bags.create", {
    ...text,
    roaster: "Sey",
    origin: "Peru",
    tasting_notes: ["Plum", mark],
    order,
  });
  const frozen = await go<Made>("bags.create", {
    ...text,
    roaster: mark,
    origin: mark,
    tasting_notes: ["Plums"],
    frozen: true,
    today: "2026-11-10",
  });
  await go("bags.freeze", { id: bag.id, today: "2026-11-05" });
  const thawed = await go<{ freezes: { id: number }[] }>("bags.thaw", { id: bag.id, today: "2026-11-08" });
  const open = await go<{ freezes: { id: number }[] }>("bags.get", { id: frozen.id });
  await go("settings.update", { price_tracking: true, weekly_grams: userId === OWNER_ID ? SECRET_GRAMS : 150 });
  const written = await go<{ id: number }>("notes.add", { bag_id: bag.id, body: mark });
  const gone = await go<Made>("bags.create", { ...text, roaster: mark });
  await go("notes.add", { bag_id: gone.id, body: mark });
  await go("bags.delete", { id: gone.id });
  await d1.db.batch([
    d1.db
      .prepare("INSERT INTO passkeys (id, user_id, public_key, name, created_at) VALUES (?, ?, X'00', ?, '')")
      .bind(`key-${userId}`, userId, mark),
    d1.db.prepare("UPDATE bags SET image_key = ? WHERE id = ?").bind(`images/bags/${mark}.jpg`, bag.id),
    d1.db.prepare("UPDATE orders SET note = ? WHERE id = ?").bind(mark, bag.order_id),
    d1.db
      .prepare("INSERT INTO notifications_sent (user_id, bag_id, kind, sent_on) VALUES (?, ?, 'ready', '2026-12-01')")
      .bind(userId, bag.id),
  ]);
  await d1.bucket.put(`images/bags/${mark}.jpg`, new Uint8Array([1]), { httpMetadata: { contentType: "image/jpeg" } });
  return {
    bag: bag.id,
    frozen: frozen.id,
    freeze: open.freezes[0].id,
    past: thawed.freezes[0].id,
    roaster: bag.roaster.id,
    roaster2: frozen.roaster.id,
    origin: bag.origin.id,
    note: bag.tasting_notes[0].id,
    note2: frozen.tasting_notes[0].id,
    written: written.id,
    order: bag.order_id,
    subscription: sub.id,
    spare: spare.id,
    trashed: (await go<{ id: number }[]>("bags.deleted"))[0].id,
  };
}

const ownedByA = async () =>
  Object.fromEntries(
    await Promise.all(
      TABLES.map(async (t) => [
        t,
        (await d1.db.prepare(`SELECT * FROM ${t} WHERE user_id = ? ORDER BY rowid`).bind(OWNER_ID).all()).results,
      ]),
    ),
  );

const MUTATING_ACTIONS = new Set(["pricing.createOrder", "pricing.createSubscription"]);
const B_SETTINGS_ACTIONS = new Set([
  "settings.update",
  "settings.updateRest",
  "settings.resetRest",
  "settings.setRestEnabled",
]);

let a: Ids;
let b: Ids;
let before: Awaited<ReturnType<typeof ownedByA>>;
let dirty: "full" | "b-settings" | "b-auth" | false = "full";

async function resetAndSeed() {
  await d1.reset();
  await d1.db
    .prepare(
      "INSERT INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (?, 'b@example.com', X'02', '', '')",
    )
    .bind(B)
    .run();
  a = await seed(OWNER_ID, SECRET);
  b = await seed(B, "Mine");
  before = await ownedByA();
  dirty = false;
}

async function resetBSettings() {
  await d1.db.batch([
    d1.db.prepare("DELETE FROM settings WHERE user_id = ?").bind(B),
    d1.db
      .prepare(
        "INSERT INTO settings (user_id, key, value) VALUES (?, 'price_tracking', '1'), (?, 'weekly_grams', '150')",
      )
      .bind(B, B),
    d1.db.prepare("DELETE FROM tombstones WHERE user_id = ?").bind(B),
  ]);
  dirty = false;
}

async function resetBAuth() {
  await d1.db.batch([
    d1.db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(B),
    d1.db.prepare("DELETE FROM auth_challenges WHERE user_id = ?").bind(B),
  ]);
  dirty = false;
}

beforeEach(async () => {
  onTestFailed(() => {
    dirty = "full";
  });
  if (dirty === "full") await resetAndSeed();
  else if (dirty === "b-settings") await resetBSettings();
  else if (dirty === "b-auth") await resetBAuth();
});

const MISSING = "NOT_FOUND";
const box = (id: number) => ({ kind: "existing", id });
/** What B tries with A's ids. An array means each input must be refused; anything else must succeed without showing A's data. */
const attempts: Record<string, () => unknown[] | { ok: unknown }> = {
  "bags.list": () => ({ ok: { roaster: undefined } }),
  "bags.get": () => [{ id: a.bag }],
  "bags.create": () => [
    { name: "x", order: box(a.order) },
    {
      name: "x",
      order: {
        kind: "new",
        seller: null,
        subscription_id: a.subscription,
        ordered_on: TODAY,
        shipping_cents: 0,
        tax_cents: 0,
        discount_cents: 0,
        total_cents: 1,
      },
    },
  ],
  "bags.update": () => [
    { id: a.bag, name: "x" },
    { id: b.bag, order: box(a.order) },
  ],
  "bags.listImages": () => [{ id: a.bag }],
  "bags.setImageFromUrl": () => [{ id: a.bag, imageUrl: "https://example.com/x.jpg" }],
  "bags.refreshImage": () => [{ id: a.bag }],
  "bags.removeImage": () => [{ id: a.bag }],
  "bags.dismissImageError": () => [{ id: a.bag }],
  "bags.delete": () => [{ id: a.bag }],
  "bags.deleted": () => ({ ok: undefined }),
  "bags.restore": () => [{ id: a.trashed }],
  "bags.freeze": () => [{ id: a.bag }],
  "bags.thaw": () => [{ id: a.frozen }],
  "bags.editFreeze": () => [{ id: a.past, started_on: "2026-11-06", ended_on: "2026-11-08" }],
  "bags.deleteFreeze": () => [{ id: a.past }],
  "notes.list": () => [{ bag_id: a.bag }],
  "notes.add": () => [{ bag_id: a.bag, body: "x" }],
  "notes.update": () => [{ id: a.written, body: "x" }],
  "notes.delete": () => [{ id: a.written }],
  "options.list": () => ({ ok: undefined }),
  "options.update": () => [
    { table: "roasters", id: a.roaster, name: "x" },
    { table: "origins", id: a.origin, name: "x" },
    { table: "tags", id: a.note, family: "red" },
  ],
  "options.merge": () => [
    { table: "roasters", id: a.roaster, into: b.roaster },
    { table: "roasters", id: b.roaster, into: a.roaster },
    { table: "tags", id: a.note, into: b.note },
    { table: "tags", id: b.note, into: a.note },
  ],
  "options.undoMerge": () => [
    {
      table: "roasters",
      into: b.roaster,
      from: { id: 987654, name: "New", rest_min_days: null },
      bags: [a.bag],
      added: [],
    },
    {
      table: "tags",
      into: b.note,
      from: { id: 987654, name: "New", kind: "tasting_note", family: null },
      bags: [a.bag],
      added: [],
    },
  ],
  "options.delete": () => [
    { table: "roasters", id: a.roaster },
    { table: "tags", id: a.note },
  ],
  "stats.get": () => ({ ok: undefined }),
  "settings.get": () => ({ ok: undefined }),
  "settings.update": () => ({ ok: { weekly_grams: 99 } }),
  "settings.rest": () => ({ ok: undefined }),
  "settings.updateRest": () => ({ ok: { windows: DEFAULT_REST_CONFIG.windows, decaf: DEFAULT_REST_CONFIG.decaf } }),
  "settings.resetRest": () => ({ ok: undefined }),
  "settings.setRestEnabled": () => ({ ok: { enabled: false } }),
  "settings.setRoasterRest": () => [{ id: a.roaster, rest_min_days: 5 }],
  "pricing.orders": () => ({ ok: undefined }),
  "pricing.ordersPage": () => ({ ok: { limit: 12 } }),
  "pricing.orderChoices": () => ({ ok: { today: TODAY, current: a.order } }),
  "pricing.spend": () => ({ ok: { today: TODAY } }),
  "pricing.getOrder": () => [{ id: a.order }],
  "pricing.createOrder": () => ({
    ok: {
      seller: "Airworks",
      ordered_on: TODAY,
      total_cents: 2400,
      shipping_cents: 0,
      tax_cents: 0,
      discount_cents: 0,
      note: "x",
    },
  }),
  "pricing.updateOrder": () => [{ id: a.order, total_cents: 1 }],
  "pricing.deleteOrder": () => [{ id: a.order }],
  "pricing.subscriptions": () => ({ ok: undefined }),
  "pricing.createSubscription": () => ({
    ok: {
      seller: "Airworks",
      name: "x",
      bags_per_box: 1,
      price_cents: 1,
      shipping_cents: 0,
      tax_cents: 0,
      active: true,
    },
  }),
  "pricing.updateSubscription": () => [{ id: a.subscription, price_cents: 1 }],
  "pricing.deleteSubscription": () => [{ id: a.spare }, { id: a.subscription }],
};
const every = Object.entries(definitions).flatMap(([group, defs]) => Object.keys(defs).map((key) => `${group}.${key}`));

function expectNothingOfA(value: unknown) {
  const text = JSON.stringify(value, (_, v) => (v instanceof Set || v instanceof Map ? [...v] : v)) ?? "";
  expect(text).not.toContain(SECRET);
  expect(text).not.toContain(String(SECRET_GRAMS));
}

describe("one user can't reach another's data", () => {
  test("every action has a case here", () => expect(Object.keys(attempts).sort()).toEqual([...every].sort()));

  test("the leak check catches A's settings, not timestamps", async () => {
    const settings = await run(OWNER_ID, "settings.get");
    expect(() => expectNothingOfA([{ nested: settings }])).toThrow(String(SECRET_GRAMS));
    expect(() => expectNothingOfA({ changed_at: "2026-12-22T13:25:18.777Z" })).not.toThrow();
  });

  test.each(every)("%s", async (name) => {
    if (MUTATING_ACTIONS.has(name)) dirty = "full";
    else if (B_SETTINGS_ACTIONS.has(name)) dirty = "b-settings";
    const attempt = attempts[name]();
    if (Array.isArray(attempt))
      for (const input of attempt)
        await expect(run(B, name, input), JSON.stringify(input)).rejects.toMatchObject({ code: MISSING });
    else expectNothingOfA(await run(B, name, attempt.ok));
    expect(await ownedByA()).toEqual(before);
  });

  test("pages, export and sync", async () => {
    const { db } = d1;
    expectNothingOfA(
      await Promise.all([
        loadQueue(db, B, TODAY),
        loadBoard(db, B, TODAY),
        loadHistory(db, B, TODAY),
        loadHistory(db, B, TODAY, `?q=${SECRET}`),
        loadStats(db, B, TODAY),
        loadPrices(db, B),
        loadPrices(db, B, undefined, { seller: "Airworks" }),
        loadPrices(db, B, undefined, { seller: SECRET }),
        run(B, "pricing.ordersPage", { limit: 12, seller: "Airworks", query: SECRET }),
        run(B, "pricing.ordersPage", { limit: 12, query: SECRET }),
        loadRewind(db, B, TODAY, "2026", 150, true),
        loadDetail(db, B, TODAY, String(a.bag)),
        loadEditBag(db, B, TODAY, String(a.bag)),
        loadEditBag(db, B, TODAY, String(b.bag)),
        loadOrderPage(db, B, String(a.order)),
        buildExport(db, B),
        exportSummary(db, B),
        changesSince(db, B, null),
        listPasskeys(db, B),
      ]),
    );
    expect((await loadDetail(db, B, TODAY, String(a.bag))).bag).toBeNull();
    // Search answers with bag ids, which the check above can't tell apart.
    expect((await loadHistory(db, B, TODAY, `?q=${SECRET}`)).inNotes).toEqual(new Set());
    expect((await loadHistory(db, OWNER_ID, TODAY, `?q=${SECRET}`)).inNotes).toEqual(new Set([a.bag]));
    const summaryB = await exportSummary(db, B);
    expect(summaryB.bags.reduce((sum, bucket) => sum + bucket.count, 0)).toBe(2);
    expect(summaryB.bags).toHaveLength(2);
    expect(summaryB.bags).toEqual(
      expect.arrayContaining([
        { state: "sealed", roast_date: "2026-11-01", count: 1 },
        { state: "frozen", roast_date: "2026-11-01", count: 1 },
      ]),
    );
    expect(summaryB.counts).toEqual({ roasters: 2, origins: 2, tags: 4, orders: 1 });
    expect(await readBagImage(d1.bucket, db, B, a.bag)).toBeNull();
    expect(await renamePasskey(db, B, `key-${OWNER_ID}`, "x")).toBe(false);
    expect(await deletePasskey(db, B, `key-${OWNER_ID}`, "")).toBeNull();
    expect(await ownedByA()).toEqual(before);
  });

  test("the native API", async () => {
    dirty = "full";
    const { token: tokenA } = await createBearerSession(d1.db, OWNER_ID, "email", "A phone");
    const sessionIdOfA = await sha256(tokenA);
    const tokenOfA = "ab".repeat(32);
    await d1.db
      .prepare(
        "INSERT INTO devices (token, environment, session_hash, created_at, last_seen_at) VALUES (?, 'production', ?, '', '')",
      )
      .bind(tokenOfA, sessionIdOfA)
      .run();

    const { token } = await createBearerSession(d1.db, B, "email", null);
    const call = (method: string, path: string, body?: unknown) =>
      handleApi(
        new Request(`https://coffee.example.com/api/v1/${path}`, {
          method,
          headers: { Authorization: `Bearer ${token}` },
          body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body),
        } as RequestInit),
        env,
        (id) => dataContext(env, id),
      );
    for (const path of ["bags", "deleted-bags", "options", "changes", "auth/passkeys"]) {
      const res = await call("GET", path);
      expect(res.status, path).toBe(200);
      expectNothingOfA(await res.json());
    }
    for (const [method, path, body] of [
      ["GET", `bags/${a.bag}`],
      ["PATCH", `bags/${a.bag}`, { name: "x" }],
      ["DELETE", `bags/${a.bag}`],
      ["POST", `deleted-bags/${a.trashed}/restore`],
      ["DELETE", `account/sessions/${sessionIdOfA}`],
      ["GET", `bags/${a.bag}/image`],
      ["PUT", `bags/${a.bag}/image`, new Uint8Array([1])],
      ["DELETE", `bags/${a.bag}/image`],
      ["DELETE", `freezes/${a.past}`],
      ["GET", `bags/${a.bag}/notes`],
      ["POST", `bags/${a.bag}/notes`, { body: "x" }],
      ["PATCH", `notes/${a.written}`, { body: "x" }],
      ["DELETE", `notes/${a.written}`],
    ] as const) {
      expect((await call(method, path, body)).status, `${method} ${path}`).toBe(404);
    }
    expect((await call("DELETE", `devices/${tokenOfA}`)).status, "DELETE devices/:token").toBe(204);
    expect(
      await d1.db
        .prepare("SELECT token, session_hash FROM devices WHERE token = ?")
        .bind(tokenOfA)
        .first<{ token: string; session_hash: string }>(),
    ).toEqual({ token: tokenOfA, session_hash: sessionIdOfA });
    expect(
      await d1.db.prepare("SELECT id_hash FROM sessions WHERE id_hash = ?").bind(sessionIdOfA).first("id_hash"),
    ).toBe(sessionIdOfA);
    expect(await ownedByA()).toEqual(before);
  });

  test("a deleted row's tombstone only reaches its owner", async () => {
    dirty = "full";
    await run(OWNER_ID, "bags.delete", { id: a.bag });
    await run(OWNER_ID, "settings.resetRest");
    expect((await changesSince(d1.db, OWNER_ID, null)).full).toBe(true);
    const since = "2026-01-01T00:00:00.000Z";
    const keys = async (user: number) =>
      (await changesSince(d1.db, user, since, Date.parse("2026-01-02"))).deleted
        .filter((t) => t.table === "bags")
        .map((t) => t.key);
    expect(await keys(OWNER_ID)).toContain(String(a.bag));
    expect(await keys(B)).not.toContain(String(a.bag));

    // SQLite hands the deleted id to the next row, whoever adds it.
    const insert = d1.db
      .prepare("INSERT INTO bags (id, user_id, name, state) VALUES (?, ?, 'New', 'sealed')")
      .bind(a.bag, B);
    await insert.run();
    expect(await keys(OWNER_ID)).toContain(String(a.bag));
    await d1.db.prepare("DELETE FROM bags WHERE id = ?").bind(a.bag).run();
    expect(await keys(OWNER_ID)).toContain(String(a.bag));
    expect(await keys(B)).toContain(String(a.bag));
  });

  test("every sync trigger clears only its own user's tombstones", async () => {
    const { results } = await d1.db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name LIKE '%_sync_insert'")
      .all<{ sql: string }>();
    expect(results).toHaveLength(11);
    for (const { sql } of results) expect(sql).toContain("DELETE FROM tombstones WHERE user_id = NEW.user_id");
  });

  test("adding a passkey through the API needs a recent sign-in", async () => {
    dirty = "b-auth";
    const env = {
      DB: d1.db,
      BACKUPS: d1.bucket,
      RP_ID: "coffee.example.com",
      ORIGIN: "https://coffee.example.com",
    } as unknown as ApiEnv;
    const post = async (path: string, signedInAt: number) => {
      const { token } = await createBearerSession(d1.db, B, "email", null, signedInAt);
      return (
        await handleApi(
          new Request(`https://coffee.example.com/api/v1/${path}`, {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: "{}",
          }),
          env,
          (id) => dataContext(env, id),
        )
      ).status;
    };
    const old = Date.now() - 16 * 60_000;
    expect(await post("auth/passkeys/options", old)).toBe(403);
    expect(await post("auth/passkeys", old)).toBe(403);
    expect(await post("auth/passkeys/options", Date.now())).toBe(200);
  });

  test("names are unique per user, not across users", async () => {
    expect(a.roaster).not.toBe(b.roaster);
    await expect(d1.db.prepare("INSERT INTO roasters (user_id, name) VALUES (?, 'sey')").bind(B).run()).rejects.toThrow(
      "UNIQUE",
    );
  });

  test("rewind availableYears and year-scoped bags stay isolated per user", async () => {
    dirty = "full";
    await run(OWNER_ID, "bags.create", {
      name: `${SECRET} 2024`,
      roast_date: "2024-06-15",
      roaster: SECRET,
      origin: SECRET,
    });
    const rewindB2026 = await loadRewind(d1.db, B, TODAY, "2026", 150, true);
    expectNothingOfA(rewindB2026);
    expect(rewindB2026.report.availableYears).toEqual([2026]);

    const rewindB2024 = await loadRewind(d1.db, B, TODAY, "2024", 150, true);
    expectNothingOfA(rewindB2024);
    expect(rewindB2024.report.totalBags).toBe(0);
    expect(rewindB2024.report.availableYears).toEqual([2026]);

    const rewindA2024 = await loadRewind(d1.db, OWNER_ID, TODAY, "2024", 150, true);
    expect(rewindA2024.report.availableYears).toEqual([2026, 2024]);
    expect(rewindA2024.report.totalBags).toBe(1);
  });

  test("serveBagImageFast blocks user B from reading user A's bag photo", async () => {
    dirty = "b-auth";
    const now = Date.UTC(2026, 11, 28, 12, 0, 0);
    let token = "";
    const cookies = {
      set(name: string, value: string) {
        if (name === SESSION_COOKIE) token = value;
      },
    } as unknown as AstroCookies;
    await createSession(d1.db, cookies, B, "email", null, now);
    const cookieHeader = `${SESSION_COOKIE}=${token}`;

    vi.stubGlobal("__DEMO_PREVIEW__", null);
    try {
      const callFast = async (method: "GET" | "HEAD", bagId: number) => {
        const waits: Promise<unknown>[] = [];
        const res = await serveBagImageFast(
          new Request(`https://coffee.example.com/api/bags/${bagId}/image`, {
            method,
            headers: { Cookie: cookieHeader },
          }),
          env as unknown as Env,
          { waitUntil: (p) => void waits.push(p) },
          now,
        );
        await Promise.all(waits);
        return res;
      };

      const ownRes = await callFast("GET", b.bag);
      expect(ownRes?.status).toBe(200);
      expect(new Uint8Array(await ownRes!.arrayBuffer())).toEqual(new Uint8Array([1]));

      const getRes = await callFast("GET", a.bag);
      expect(getRes?.status).toBe(404);

      const headRes = await callFast("HEAD", a.bag);
      expect(headRes?.status).toBe(404);

      const bagRowA = await d1.db
        .prepare("SELECT image_key FROM bags WHERE user_id = ? AND id = ?")
        .bind(OWNER_ID, a.bag)
        .first<{ image_key: string | null }>();
      expect(bagRowA).toEqual({ image_key: `images/bags/${SECRET}.jpg` });

      const r2ObjA = await d1.bucket.get(`images/bags/${SECRET}.jpg`);
      expect(r2ObjA).not.toBeNull();
      expect(new Uint8Array(await r2ObjA!.arrayBuffer())).toEqual(new Uint8Array([1]));

      expect(await ownedByA()).toEqual(before);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
