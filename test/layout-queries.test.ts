import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { NAMED_SINCE, passkeyAccount, registerPasskey, registrationOptions } from "../src/lib/auth/passkeys";
import { OWNER_ID, SYSTEM_ID } from "../src/lib/auth/users";
import { createBag } from "../src/lib/db/bags";
import { addNote } from "../src/lib/db/notes";
import { getOrder, listUnlinkedBags } from "../src/lib/db/pricing";
import { updateSettings } from "../src/lib/db/stats";
import { loadAppLayout } from "../src/lib/layout";
import { bagCreate } from "../src/shared/schemas";
import { loadDetail, loadEditBag } from "../src/views/Detail";
import { loadOrderPage, loadOrderPageWithSettings } from "../src/views/Prices";
import { loadRewindPage } from "../src/views/Rewind";
import { loadStats } from "../src/views/Stats";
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
  stages: number;
  stageStatements: string[][];
  batchCalls: number;
  unbatchedCalls: number;
  statements: string[];
}

function spyDb(raw: D1Database): { db: D1Database; log: QueryLog } {
  const log: QueryLog = {
    roundTrips: 0,
    stages: 0,
    stageStatements: [],
    batchCalls: 0,
    unbatchedCalls: 0,
    statements: [],
  };
  const sqlByStmt = new WeakMap<object, string>();
  let inFlight = 0;

  const track = <T>(stmts: string[], run: () => Promise<T>): Promise<T> => {
    if (inFlight === 0) {
      log.stages++;
      log.stageStatements.push([]);
    }
    log.stageStatements[log.stageStatements.length - 1].push(...stmts);
    inFlight++;
    return Promise.resolve()
      .then(() => run())
      .finally(() => {
        inFlight--;
      });
  };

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
            return track([sql], () => (target[prop] as (...a: unknown[]) => Promise<unknown>)(...args));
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
          const batchSql: string[] = [];
          const unwrapped = stmts.map((s) => {
            const rawStmt = (s as unknown as { __raw?: D1PreparedStatement }).__raw ?? s;
            const sql = sqlByStmt.get(rawStmt) ?? "<unknown>";
            log.statements.push(sql);
            batchSql.push(sql);
            return rawStmt;
          });
          return track(batchSql, () => target.batch(unwrapped));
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
      .prepare(
        "EXPLAIN QUERY PLAN SELECT MIN(roast_date) AS first FROM bags WHERE user_id = ? AND roast_date IS NOT NULL",
      )
      .bind(OWNER_ID)
      .all<{ detail: string }>();
    const plan = results.map((r) => r.detail).join(" | ");
    expect(plan).toContain("bags_user_roast_date");
  });

  test("loadAppLayout finds the rename code for an older passkey with 1 statement in its batch", async () => {
    const before = Date.parse("2026-12-23T11:00:00.000Z");
    const { challenge } = await registrationOptions(local.db, OWNER_ID, RP, before);
    expect(
      await registerPasskey(
        local.db,
        RP,
        authenticator(RP.rpID, RP.origin).register(challenge),
        "old-key",
        OWNER_ID,
        before,
      ),
    ).not.toBeNull();

    const expected = (await passkeyAccount(local.db, OWNER_ID)).code;
    const { db, log } = spyDb(local.db);
    const { passkeyRename } = await loadAppLayout(db, OWNER_ID, TODAY);

    expect(expected).toBeTruthy();
    expect(passkeyRename).toBe(expected);
    expect(log.roundTrips).toBe(1);
    expect(log.statements.filter((sql) => sql.includes("FROM passkeys"))).toHaveLength(1);
  });

  test("loadAppLayout runs in 1 db.batch round trip in both Rewind season and off-season", async () => {
    await createBag(local.db, OWNER_ID, makeBag({ name: "Old Roast", roast_date: "2026-01-15", amount_g: 250 }), TODAY);
    await local.db
      .prepare(
        "INSERT INTO settings (user_id, key, value) VALUES (?, 'service_mode', 'read_only') ON CONFLICT (user_id, key) DO UPDATE SET value = 'read_only'",
      )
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

    const unpricedBag = await createBag(
      local.db,
      OWNER_ID,
      makeBag({ name: "No Order Bag", amount_g: 250, roast_date: TODAY }),
      TODAY,
    );
    await addNote(local.db, OWNER_ID, unpricedBag.id, "Bright and floral");

    const unpricedSpy = spyDb(local.db);
    const unpricedDetail = await loadDetail(unpricedSpy.db, OWNER_ID, TODAY, String(unpricedBag.id));
    expect(unpricedDetail.bag?.id).toBe(unpricedBag.id);
    expect(unpricedDetail.notes).toHaveLength(1);
    expect(unpricedDetail.price).toBeNull();
    expect(unpricedSpy.log.stages).toBe(1);
    expect(unpricedSpy.log.statements.some((s) => s.includes("SELECT order_id FROM bags"))).toBe(false);

    const pricedBag = await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Ordered Bag",
        amount_g: 250,
        roast_date: TODAY,
        order: {
          kind: "new",
          seller: "Sey",
          subscription_id: null,
          ordered_on: TODAY,
          shipping_cents: 0,
          tax_cents: 0,
          discount_cents: 0,
          total_cents: 2400,
        },
      }),
      TODAY,
    );
    const pricedSpy = spyDb(local.db);
    const pricedDetail = await loadDetail(pricedSpy.db, OWNER_ID, TODAY, String(pricedBag.id));
    expect(pricedDetail.bag?.id).toBe(pricedBag.id);
    expect(pricedDetail.price?.cost_cents).toBe(2400);
    expect(pricedSpy.log.stages).toBe(2);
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
    expect(missingEdit.imgSrc).toBeNull();

    await local.db
      .prepare("UPDATE bags SET image_key = ? WHERE user_id = ? AND id = ?")
      .bind("bags/1/photo.webp", OWNER_ID, pricedBag.id)
      .run();

    const editSpy = spyDb(local.db);
    const editData = await loadEditBag(editSpy.db, OWNER_ID, TODAY, String(pricedBag.id));
    expect(editData.bag?.id).toBe(pricedBag.id);
    expect(editData.lists).not.toBeNull();
    expect(editData.pricing).not.toBeNull();
    expect(editData.imgSrc).toBe(`/api/bags/${pricedBag.id}/image?v=${encodeURIComponent("bags/1/photo.webp")}`);
    expect(editSpy.log.stages).toBe(2);

    const customEdit = await loadEditBag(local.db, OWNER_ID, TODAY, String(pricedBag.id), (b) =>
      b.image_key ? `/demo-bags/${b.image_key}` : null,
    );
    expect(customEdit.imgSrc).toBe("/demo-bags/bags/1/photo.webp");
  });

  test("loadStats only loads spend when price tracking is enabled", async () => {
    await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Worka",
        roaster: "Sey",
        amount_g: 250,
        roast_date: "2026-06-10",
        order: {
          kind: "new",
          seller: "Sey",
          subscription_id: null,
          ordered_on: "2026-06-08",
          shipping_cents: 400,
          tax_cents: 0,
          discount_cents: 0,
          total_cents: 2400,
        },
      }),
      TODAY,
    );

    await updateSettings(local.db, OWNER_ID, { price_tracking: true });
    const onSpy = spyDb(local.db);
    const withPrices = await loadStats(onSpy.db, OWNER_ID, TODAY);
    expect(onSpy.log.stages).toBe(2);
    expect(onSpy.log.batchCalls).toBe(2);
    expect(onSpy.log.unbatchedCalls).toBe(0);
    expect(onSpy.log.statements.filter((s) => s.includes("FROM settings"))).toHaveLength(1);
    expect(withPrices.spend).not.toBeNull();
    expect(withPrices.spend?.total).toBe(2400);
    expect(withPrices.spend?.pricedBags).toBe(1);

    await updateSettings(local.db, OWNER_ID, { price_tracking: false });
    const offSpy = spyDb(local.db);
    const withoutPrices = await loadStats(offSpy.db, OWNER_ID, TODAY);
    expect(offSpy.log.stages).toBe(1);
    expect(offSpy.log.batchCalls).toBe(1);
    expect(offSpy.log.unbatchedCalls).toBe(0);
    expect(offSpy.log.statements.some((sql) => sql.includes("FROM orders"))).toBe(false);
    expect(withoutPrices.spend).toBeNull();
  });

  test("loadEditBag includes old bag orders and gates pricing on price_tracking", async () => {
    const oldBag = await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Spring Lot",
        amount_g: 250,
        roast_date: "2026-03-10",
        order: {
          kind: "new",
          seller: "Sey",
          subscription_id: null,
          ordered_on: "2026-03-01",
          shipping_cents: 0,
          tax_cents: 0,
          discount_cents: 0,
          total_cents: 2200,
        },
      }),
      TODAY,
    );

    await updateSettings(local.db, OWNER_ID, { price_tracking: true });
    const onSpy = spyDb(local.db);
    const editOn = await loadEditBag(onSpy.db, OWNER_ID, TODAY, String(oldBag.id));
    expect(onSpy.log.stages).toBe(2);
    expect(editOn.pricing?.orders.some((o) => o.id === oldBag.order_id)).toBe(true);

    await updateSettings(local.db, OWNER_ID, { price_tracking: false });
    const offSpy = spyDb(local.db);
    const editOff = await loadEditBag(offSpy.db, OWNER_ID, TODAY, String(oldBag.id));
    expect(offSpy.log.stages).toBe(1);
    expect(editOff.pricing).toBeNull();

    const detailOffSpy = spyDb(local.db);
    const detailOff = await loadDetail(detailOffSpy.db, OWNER_ID, TODAY, String(oldBag.id));
    expect(detailOffSpy.log.stages).toBe(1);
    expect([...offSpy.log.statements, ...detailOffSpy.log.statements].some((sql) => sql.includes("FROM orders"))).toBe(
      false,
    );
    expect(detailOff.price).toBeNull();
  });

  test("loadRewindPage checks readiness before loading bags and optional spend", async () => {
    // No bags yet -> insufficient_history in 1 stage
    const emptySpy = spyDb(local.db);
    const empty = await loadRewindPage(emptySpy.db, OWNER_ID, TODAY, null);
    expect(empty.status).toBe("insufficient_history");
    expect(empty.rewindInNav).toBe(false);
    if (empty.status === "insufficient_history") {
      expect(empty.firstRoast).toBeNull();
      expect(empty.daysRemaining).toBeNull();
    }
    expect(emptySpy.log.stages).toBe(1);

    await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Winter Lot",
        roaster: "Sey",
        amount_g: 250,
        roast_date: "2026-02-15",
        order: {
          kind: "new",
          seller: "Sey",
          subscription_id: null,
          ordered_on: "2026-02-10",
          shipping_cents: 0,
          tax_cents: 0,
          discount_cents: 0,
          total_cents: 2600,
        },
      }),
      TODAY,
    );

    // price_tracking on -> returns ready report + spend
    await updateSettings(local.db, OWNER_ID, { rewind_enabled: true, price_tracking: true });
    const onSpy = spyDb(local.db);
    const withPrices = await loadRewindPage(onSpy.db, OWNER_ID, TODAY, null);
    expect(onSpy.log.stages).toBe(2);
    expect(onSpy.log.statements.filter((s) => s.includes("FROM settings"))).toHaveLength(1);
    expect(withPrices.status).toBe("ready");
    if (withPrices.status === "ready") {
      expect(withPrices.report.year).toBe(2026);
      expect(withPrices.spend?.total).toBe(2600);
      expect(withPrices.rewindInNav).toBe(true);
    }

    // price_tracking off -> spend is null
    await updateSettings(local.db, OWNER_ID, { price_tracking: false });
    const offSpy = spyDb(local.db);
    const withoutPrices = await loadRewindPage(offSpy.db, OWNER_ID, TODAY, null);
    expect(offSpy.log.stages).toBe(2);
    expect(offSpy.log.statements.some((sql) => sql.includes("FROM orders"))).toBe(false);
    expect(withoutPrices.status).toBe("ready");
    if (withoutPrices.status === "ready") {
      expect(withoutPrices.spend).toBeNull();
    }

    // rewind_enabled off -> returns disabled in 1 stage
    await updateSettings(local.db, OWNER_ID, { rewind_enabled: false });
    const disabledSpy = spyDb(local.db);
    const disabled = await loadRewindPage(disabledSpy.db, OWNER_ID, TODAY, null);
    expect(disabled.status).toBe("disabled");
    expect(disabled.rewindInNav).toBe(false);
    expect(disabledSpy.log.stages).toBe(1);
  });

  test("loadOrderPageWithSettings runs in 1 db.batch call and queries settings once", async () => {
    await updateSettings(local.db, OWNER_ID, { price_tracking: true, coffee_name_enabled: true });
    const linked = await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Linked Lot",
        roaster: "Sey",
        amount_g: 250,
        roast_date: "2026-12-08",
        order: {
          kind: "new",
          seller: "Sey",
          subscription_id: null,
          ordered_on: "2026-12-06",
          shipping_cents: 400,
          tax_cents: 0,
          discount_cents: 0,
          total_cents: 2800,
        },
      }),
      TODAY,
    );

    const noUnlinkedSpy = spyDb(local.db);
    const noUnlinked = await loadOrderPageWithSettings(noUnlinkedSpy.db, OWNER_ID, String(linked.order_id));
    expect(noUnlinkedSpy.log.batchCalls).toBe(1);
    expect(noUnlinkedSpy.log.unbatchedCalls).toBe(0);
    expect(noUnlinkedSpy.log.roundTrips).toBe(1);
    expect(noUnlinkedSpy.log.statements.filter((s) => s.includes("FROM settings"))).toHaveLength(1);
    expect(noUnlinked.settings.price_tracking).toBe(true);
    expect(noUnlinked.order).toEqual(await getOrder(local.db, OWNER_ID, linked.order_id!));
    expect(noUnlinked.sellers).toEqual(["Sey"]);
    expect(noUnlinked.unlinkedBags).toEqual([]);

    await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Loose Lot",
        roaster: "La Cabra",
        origin: "Ethiopia",
        processing: ["Washed"],
        amount_g: 250,
        roast_date: "2026-12-09",
      }),
      TODAY,
    );
    await updateSettings(local.db, OWNER_ID, { coffee_name_enabled: false });

    const withUnlinkedSpy = spyDb(local.db);
    const withUnlinked = await loadOrderPageWithSettings(withUnlinkedSpy.db, OWNER_ID, String(linked.order_id));
    expect(withUnlinkedSpy.log.batchCalls).toBe(1);
    expect(withUnlinkedSpy.log.unbatchedCalls).toBe(0);
    expect(withUnlinkedSpy.log.roundTrips).toBe(1);
    expect(withUnlinkedSpy.log.statements.filter((s) => s.includes("FROM settings"))).toHaveLength(1);
    expect(withUnlinked.settings.coffee_name_enabled).toBe(false);
    expect(withUnlinked.order).toEqual(await getOrder(local.db, OWNER_ID, linked.order_id!));
    expect(withUnlinked.unlinkedBags).toEqual(await listUnlinkedBags(local.db, OWNER_ID));
    expect(withUnlinked.unlinkedBags).toHaveLength(1);
    expect(withUnlinked.unlinkedBags[0].name).toContain("Washed");

    const demoSpy = spyDb(local.db);
    const demoPage = await loadOrderPage(demoSpy.db, OWNER_ID, String(linked.order_id), { coffeeNameEnabled: false });
    expect(demoSpy.log.batchCalls).toBe(1);
    expect(demoSpy.log.unbatchedCalls).toBe(0);
    expect(demoSpy.log.roundTrips).toBe(1);
    expect(demoSpy.log.statements.filter((s) => s.includes("FROM settings"))).toHaveLength(0);
    expect(demoPage).toEqual({
      order: withUnlinked.order,
      sellers: withUnlinked.sellers,
      unlinkedBags: withUnlinked.unlinkedBags,
    });

    const invalidSpy = spyDb(local.db);
    const invalid = await loadOrderPageWithSettings(invalidSpy.db, OWNER_ID, "not-an-id");
    expect(invalidSpy.log.batchCalls).toBe(1);
    expect(invalidSpy.log.unbatchedCalls).toBe(0);
    expect(invalidSpy.log.roundTrips).toBe(1);
    expect(invalidSpy.log.statements.filter((s) => s.includes("FROM settings"))).toHaveLength(1);
    expect(invalid.order).toBeNull();
    expect(invalid.sellers).toEqual(["Sey"]);
    expect(invalid.unlinkedBags).toEqual([]);
  });

  test("loadAppLayout returns no rename code for passkeys created at or after NAMED_SINCE", async () => {
    const at = Date.parse(NAMED_SINCE);
    const { challenge } = await registrationOptions(local.db, OWNER_ID, RP, at);
    await registerPasskey(local.db, RP, authenticator(RP.rpID, RP.origin).register(challenge), "new-key", OWNER_ID, at);
    const { db, log } = spyDb(local.db);
    expect((await loadAppLayout(db, OWNER_ID, TODAY)).passkeyRename).toBeNull();
    expect(log.roundTrips).toBe(1);
    expect(log.statements.filter((sql) => sql.includes("FROM passkeys"))).toHaveLength(1);
  });
});
