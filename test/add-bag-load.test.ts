import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag } from "../src/lib/db/bags";
import { setRestEnabled } from "../src/lib/db/rest";
import { updateSettings } from "../src/lib/db/stats";
import { bagCreate, orderChoice } from "../src/shared/schemas";
import { loadAddBag } from "../src/views/AddBag";
import { localD1 } from "./helpers/d1";

let d1: Awaited<ReturnType<typeof localD1>>;
const TODAY = "2026-12-20";

beforeAll(async () => {
  d1 = await localD1();
}, 60_000);
afterAll(() => d1?.dispose());
beforeEach(() => d1.reset());

const addBag = (fields: Record<string, unknown>) => {
  const { today: _today, ...bag } = bagCreate.parse({ name: "Test bag", ...fields });
  return createBag(d1.db, OWNER_ID, bag, TODAY);
};

const newOrder = (fields: Record<string, unknown> = {}) =>
  orderChoice.parse({ kind: "new", ordered_on: TODAY, total_cents: 3000, ...fields });

describe("loadAddBag", () => {
  it("skips order queries, clears fromOrder/roaster, and uses global 60-day roast date when price_tracking is off", async () => {
    const ordered = await addBag({
      name: "Order bag",
      roaster: "Acme",
      roast_date: "2026-12-01",
      order: newOrder({ seller: "Acme" }),
    });
    await addBag({ name: "Newer global bag", roast_date: "2026-12-15" });
    await updateSettings(d1.db, OWNER_ID, {
      price_tracking: false,
      agtron_enabled: true,
      coffee_name_enabled: false,
    });
    await setRestEnabled(d1.db, OWNER_ID, true);

    const queries: string[] = [];
    const spyDb = new Proxy(d1.db, {
      get(target, prop, receiver) {
        if (prop === "prepare") {
          return (sql: string) => {
            queries.push(sql);
            return target.prepare(sql);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    const result = await loadAddBag(
      spyDb,
      OWNER_ID,
      TODAY,
      new URLSearchParams(`order=${ordered.order_id}&roaster=Acme`),
    );

    expect(queries.some((sql) => sql.includes("FROM orders"))).toBe(false);
    expect(result.pricing).toBeNull();
    expect(result.fromOrder).toBeNull();
    expect(result.roaster).toBeNull();
    expect(result.lastRoastDate).toBe("2026-12-15");
    expect(result.today).toBe(TODAY);
    expect(result.agtron).toBe(true);
    expect(result.coffeeName).toBe(false);
    expect(result.rest).toBe(true);
    expect(result.settings.price_tracking).toBe(false);
    expect(result.lists.roasters.some((r) => r.name === "Acme")).toBe(true);
  });

  it("loads pricing and uses order-scoped roast date and roaster for a valid order when price_tracking is on", async () => {
    await updateSettings(d1.db, OWNER_ID, { price_tracking: true });
    const ordered = await addBag({
      name: "Order bag",
      roaster: "Acme",
      roast_date: "2026-12-05",
      order: newOrder({ seller: "Acme" }),
    });
    // Newer bag outside the order should not override the order's roast date.
    await addBag({ name: "Newer bag", roast_date: "2026-12-18" });

    const withRoaster = await loadAddBag(
      d1.db,
      OWNER_ID,
      TODAY,
      new URLSearchParams(`order=${ordered.order_id}&roaster=Acme`),
    );
    expect(withRoaster.pricing).not.toBeNull();
    expect(withRoaster.pricing?.orders.some((o) => o.id === ordered.order_id)).toBe(true);
    expect(withRoaster.fromOrder).toBe(ordered.order_id);
    expect(withRoaster.roaster).toBe("Acme");
    expect(withRoaster.lastRoastDate).toBe("2026-12-05");

    const withoutRoaster = await loadAddBag(d1.db, OWNER_ID, TODAY, new URLSearchParams(`order=${ordered.order_id}`));
    expect(withoutRoaster.fromOrder).toBe(ordered.order_id);
    expect(withoutRoaster.roaster).toBeNull();
    expect(withoutRoaster.lastRoastDate).toBe("2026-12-05");
  });

  it("uses the order's roast date even if older than 60 days, and falls back to global roast date when the order has none", async () => {
    await updateSettings(d1.db, OWNER_ID, { price_tracking: true });
    const oldOrdered = await addBag({
      name: "Old order bag",
      roast_date: "2026-09-01",
      order: newOrder({ seller: "Old Seller" }),
    });
    const undatedOrdered = await addBag({
      name: "Undated order bag",
      roast_date: null,
      order: newOrder({ seller: "Undated Seller" }),
    });
    await addBag({ name: "Recent global bag", roast_date: "2026-12-18" });

    const fromOld = await loadAddBag(d1.db, OWNER_ID, TODAY, new URLSearchParams(`order=${oldOrdered.order_id}`));
    expect(fromOld.fromOrder).toBe(oldOrdered.order_id);
    expect(fromOld.lastRoastDate).toBe("2026-09-01");

    const fromUndated = await loadAddBag(
      d1.db,
      OWNER_ID,
      TODAY,
      new URLSearchParams(`order=${undatedOrdered.order_id}`),
    );
    expect(fromUndated.fromOrder).toBe(undatedOrdered.order_id);
    expect(fromUndated.lastRoastDate).toBe("2026-12-18");
  });

  it("clears fromOrder/roaster and falls back to global 60-day roast date for missing, unknown, or invalid order params", async () => {
    await updateSettings(d1.db, OWNER_ID, { price_tracking: true });
    await addBag({ name: "Older than 60 days", roast_date: "2026-10-01" });
    await addBag({
      name: "Order bag",
      roast_date: "2026-12-12",
      order: newOrder({ seller: "Acme" }),
    });

    for (const query of [
      "",
      "roaster=Acme",
      "order=99999&roaster=Acme",
      "order=0&roaster=Acme",
      "order=-5&roaster=Acme",
      "order=1.5&roaster=Acme",
      "order=abc&roaster=Acme",
    ]) {
      const result = await loadAddBag(d1.db, OWNER_ID, TODAY, new URLSearchParams(query));
      expect(result.pricing, query).not.toBeNull();
      expect(result.fromOrder, query).toBeNull();
      expect(result.roaster, query).toBeNull();
      expect(result.lastRoastDate, query).toBe("2026-12-12");
    }
  });

  it("respects the 60-day lookback window for global lastRoastDate", async () => {
    await addBag({ name: "Too old", roast_date: "2026-10-20" }); // 61 days before 2026-12-20
    const beforeBoundary = await loadAddBag(d1.db, OWNER_ID, TODAY, new URLSearchParams());
    expect(beforeBoundary.lastRoastDate).toBeNull();

    await addBag({ name: "On boundary", roast_date: "2026-10-21" }); // exactly 60 days before 2026-12-20
    const onBoundary = await loadAddBag(d1.db, OWNER_ID, TODAY, new URLSearchParams());
    expect(onBoundary.lastRoastDate).toBe("2026-10-21");
  });
});
