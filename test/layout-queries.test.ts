import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { NAMED_SINCE, passkeyAccount, passkeyRenameCode, registerPasskey, registrationOptions } from "../src/lib/auth/passkeys";
import { OWNER_ID, SYSTEM_ID } from "../src/lib/auth/users";
import { createBag } from "../src/lib/db/bags";
import { addNote } from "../src/lib/db/notes";
import { updateSettings } from "../src/lib/db/stats";
import { loadAppLayout } from "../src/lib/layout";
import { bagCreate } from "../src/shared/schemas";
import { loadDetail, loadEditBag } from "../src/views/Detail";
import { authenticator } from "./helpers/authenticator";
import { localD1 } from "./helpers/d1";

const RP = {
  rpID: "coffee.example.com",
  origin: "https://coffee.example.com",
  origins: ["https://coffee.example.com"],
  local: false,
};

const makeBag = (input: Record<string, unknown>) => {
  const { today: _today, ...bag } = bagCreate.parse(input);
  return bag;
};

let local: Awaited<ReturnType<typeof localD1>>;
beforeAll(async () => {
  local = await localD1();
});
afterAll(() => local.dispose());
beforeEach(async () => {
  await local.reset();
  await local.db.batch([
    local.db.prepare("DELETE FROM passkeys"),
    local.db.prepare("DELETE FROM auth_challenges"),
    local.db.prepare("DELETE FROM settings WHERE user_id = ? AND key = 'service_mode'").bind(SYSTEM_ID),
  ]);
});

const TODAY = "2026-12-20";

interface QueryLog {
  roundTrips: number;
  batchCalls: number;
  unbatchedCalls: number;
  statements: string[];
}

function spyDb(raw: D1Database): { db: D1Database; log: QueryLog } {
  const log: QueryLog = { roundTrips: 0, batchCalls: 0, unbatchedCalls: 0, statements: [] };
  const sqlByStmt = new WeakMap<object, string>();

  const wrapStmt = (stmt: D1PreparedStatement, sql: string): D1PreparedStatement => {
    sqlByStmt.set(stmt, sql);
    return new Proxy(stmt, {
      get(target, prop, receiver) {
        if (prop === "bind") {
          return (...args: unknown[]) => wrapStmt(target.bind(...args), sql);
        }
        if (prop === "first" || prop === "all" || prop === "run" || prop === "raw") {
          return (...args: unknown[]) => {
            log.roundTrips++;
            log.unbatchedCalls++;
            log.statements.push(sql);
            return (target[prop] as (...a: unknown[]) => unknown)(...args);
          };
        }
        if (prop === "__raw") return target;
        return Reflect.get(target, prop, receiver);
      },
    });
  };

  const db = new Proxy(raw, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (sql: string) => wrapStmt(target.prepare(sql), sql);
      }
      if (prop === "batch") {
        return (stmts: D1PreparedStatement[]) => {
          log.roundTrips++;
          log.batchCalls++;
          const unwrapped = stmts.map((s) => {
            const rawStmt = (s as unknown as { __raw?: D1PreparedStatement }).__raw ?? s;
            log.statements.push(sqlByStmt.get(rawStmt) ?? "<unknown>");
            return rawStmt;
          });
          return target.batch(unwrapped);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  return { db, log };
}

describe("query batching and index regressions", () => {
  test("rewindReady query uses bags_user_roast_date index", async () => {
    const { results } = await local.db
      .prepare("EXPLAIN QUERY PLAN SELECT MIN(roast_date) AS first FROM bags WHERE user_id = ? AND roast_date IS NOT NULL")
      .bind(OWNER_ID)
      .all<{ detail: string }>();
    const plan = results.map((r) => r.detail).join(" | ");
    expect(plan).toContain("bags_user_roast_date");
  });

  test("passkeyRenameCode executes at most 1 D1 statement when user has an older passkey", async () => {
    const before = Date.parse("2026-12-23T11:00:00.000Z");
    const { challenge } = await registrationOptions(local.db, OWNER_ID, RP, before);
    expect(
      await registerPasskey(local.db, RP, authenticator(RP.rpID, RP.origin).register(challenge), "old-key", OWNER_ID, before),
    ).not.toBeNull();

    const expected = (await passkeyAccount(local.db, OWNER_ID)).code;
    const { db, log } = spyDb(local.db);
    const code = await passkeyRenameCode(db, OWNER_ID);

    expect(code).toBe(expected);
    expect(log.roundTrips).toBe(1);
    expect(log.statements).toHaveLength(1);
    expect(log.statements[0]).toContain("JOIN users");
  });

  test("loadAppLayout runs in 1 db.batch round trip in both Rewind season and off-season", async () => {
    await createBag(local.db, OWNER_ID, makeBag({ name: "Old Roast", roast_date: "2026-01-15", amount_g: 250 }), TODAY);
    await local.db
      .prepare("INSERT INTO settings (user_id, key, value) VALUES (?, 'service_mode', 'read_only') ON CONFLICT (user_id, key) DO UPDATE SET value = 'read_only'")
      .bind(SYSTEM_ID)
      .run();

    const inSeasonSpy = spyDb(local.db);
    const inSeason = await loadAppLayout(inSeasonSpy.db, OWNER_ID, "2026-12-20");
    expect(inSeasonSpy.log.batchCalls).toBe(1);
    expect(inSeasonSpy.log.unbatchedCalls).toBe(0);
    expect(inSeason.readOnly).toBe(true);
    expect(inSeason.showRewind).toBe(true);

    const offSeasonSpy = spyDb(local.db);
    const offSeason = await loadAppLayout(offSeasonSpy.db, OWNER_ID, "2026-06-15");
    expect(offSeasonSpy.log.batchCalls).toBe(1);
    expect(offSeasonSpy.log.unbatchedCalls).toBe(0);
    expect(offSeason.readOnly).toBe(true);
    expect(offSeason.showRewind).toBe(false);
    expect(offSeasonSpy.log.statements.some((s) => s.includes("MIN(roast_date)"))).toBe(false);

    const withKnownRewindSpy = spyDb(local.db);
    const withKnownRewind = await loadAppLayout(withKnownRewindSpy.db, OWNER_ID, "2026-12-20", {
      settings: inSeason.appSettings,
      rewindInNav: false,
    });
    expect(withKnownRewindSpy.log.batchCalls).toBe(1);
    expect(withKnownRewindSpy.log.unbatchedCalls).toBe(0);
    expect(withKnownRewind.showRewind).toBe(false);
    expect(withKnownRewindSpy.log.statements.some((s) => s.includes("MIN(roast_date)"))).toBe(false);
    expect(withKnownRewindSpy.log.statements.some((s) => s.includes("SELECT key, value FROM settings"))).toBe(false);
  });

  test("loadDetail avoids redundant bags.order_id lookup and handles missing bags cleanly", async () => {
    await updateSettings(local.db, OWNER_ID, { price_tracking: true });

    const unpricedBag = await createBag(local.db, OWNER_ID, makeBag({ name: "No Order Bag", amount_g: 250, roast_date: TODAY }), TODAY);
    await addNote(local.db, OWNER_ID, unpricedBag.id, "Bright and floral");

    const unpricedSpy = spyDb(local.db);
    const unpricedDetail = await loadDetail(unpricedSpy.db, OWNER_ID, TODAY, String(unpricedBag.id));
    expect(unpricedDetail.bag?.id).toBe(unpricedBag.id);
    expect(unpricedDetail.notes).toHaveLength(1);
    expect(unpricedDetail.price).toBeNull();
    expect(unpricedSpy.log.statements.some((s) => s.includes("SELECT order_id FROM bags"))).toBe(false);

    const pricedBag = await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Ordered Bag",
        amount_g: 250,
        roast_date: TODAY,
        order: { kind: "new", seller: "Sey", subscription_id: null, ordered_on: TODAY, shipping_cents: 0, tax_cents: 0, discount_cents: 0, total_cents: 2400 },
      }),
      TODAY,
    );
    const pricedSpy = spyDb(local.db);
    const pricedDetail = await loadDetail(pricedSpy.db, OWNER_ID, TODAY, String(pricedBag.id));
    expect(pricedDetail.bag?.id).toBe(pricedBag.id);
    expect(pricedDetail.price?.cost_cents).toBe(2400);
    expect(pricedSpy.log.statements.some((s) => s.includes("SELECT order_id FROM bags"))).toBe(false);

    const missingDetail = await loadDetail(local.db, OWNER_ID, TODAY, "999999");
    expect(missingDetail.bag).toBeNull();
    expect(missingDetail.notes).toEqual([]);
    expect(missingDetail.price).toBeNull();

    const invalidDetail = await loadDetail(local.db, OWNER_ID, TODAY, "not-a-number");
    expect(invalidDetail.bag).toBeNull();
    expect(invalidDetail.notes).toEqual([]);

    const missingEdit = await loadEditBag(local.db, OWNER_ID, TODAY, "999999");
    expect(missingEdit.bag).toBeNull();
    expect(missingEdit.lists).toBeNull();
    expect(missingEdit.pricing).toBeNull();

    const editData = await loadEditBag(local.db, OWNER_ID, TODAY, String(pricedBag.id));
    expect(editData.bag?.id).toBe(pricedBag.id);
    expect(editData.lists).not.toBeNull();
    expect(editData.pricing).not.toBeNull();
  });

  test("NAMED_SINCE boundary still returns null for passkeys created at or after NAMED_SINCE", async () => {
    const at = Date.parse(NAMED_SINCE);
    const { challenge } = await registrationOptions(local.db, OWNER_ID, RP, at);
    await registerPasskey(local.db, RP, authenticator(RP.rpID, RP.origin).register(challenge), "new-key", OWNER_ID, at);
    const { db, log } = spyDb(local.db);
    expect(await passkeyRenameCode(db, OWNER_ID)).toBeNull();
    expect(log.statements).toHaveLength(1);
  });
});
