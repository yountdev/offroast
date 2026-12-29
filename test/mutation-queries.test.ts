import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { definitions, type DataContext, type ImageStore } from "../src/actions/definitions";
import { handleApi, type ApiEnv } from "../src/lib/api/v1";
import { createBearerSession } from "../src/lib/auth/sessions";
import { OWNER_ID } from "../src/lib/auth/users";
import { dataContext } from "../src/lib/data-context";
import { createBag, freezeBag, getBag, thawBag } from "../src/lib/db/bags";
import { updateSettings } from "../src/lib/db/stats";
import { bagCreate, type MergeUndo } from "../src/shared/schemas";
import { localD1 } from "./helpers/d1";

const TODAY = "2026-12-20";

const makeBag = (input: Record<string, unknown>) => {
  const { today: _today, ...bag } = bagCreate.parse(input);
  return bag;
};

interface QueryLog {
  roundTrips: number;
  stages: number;
  batchCalls: number;
  unbatchedCalls: number;
  statements: string[];
}

function spyDb(raw: D1Database): { db: D1Database; log: QueryLog } {
  const log: QueryLog = { roundTrips: 0, stages: 0, batchCalls: 0, unbatchedCalls: 0, statements: [] };
  const sqlByStmt = new WeakMap<object, string>();
  let inFlight = 0;

  const track = <T>(run: () => Promise<T>): Promise<T> => {
    if (inFlight === 0) log.stages++;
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
            return track(() => (target[prop] as (...a: unknown[]) => Promise<unknown>)(...args));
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
          return track(() => target.batch(unwrapped));
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  return { db, log };
}

let local: Awaited<ReturnType<typeof localD1>>;
let token: string;

beforeAll(async () => {
  local = await localD1();
}, 60_000);
afterAll(() => local.dispose());
beforeEach(async () => {
  await local.reset();
  await local.db.batch([
    local.db.prepare("DELETE FROM devices"),
    local.db.prepare("DELETE FROM sessions"),
    local.db.prepare("DELETE FROM login_tokens"),
  ]);
  token = (await createBearerSession(local.db, OWNER_ID, "passkey", "Test Device")).token;
});

function makeCtx(db: D1Database, scrape?: ImageStore["scrape"], deferred: Promise<unknown>[] = []): DataContext {
  const images: ImageStore = {
    scrape: scrape ?? vi.fn(async () => ({ ok: false as const, reason: "stubbed" })),
    listUrls: vi.fn(async () => ({ ok: false as const, reason: "stubbed" })),
    storeFromUrl: vi.fn(async () => ({ ok: false as const, reason: "stubbed" })),
    remove: vi.fn(async () => {}),
  };
  return {
    db,
    userId: OWNER_ID,
    images,
    today: () => TODAY,
    defer: (work) => {
      deferred.push(work);
    },
  };
}

function makeApi(db: D1Database, scrape?: ImageStore["scrape"], deferred: Promise<unknown>[] = []) {
  const env: ApiEnv = {
    DB: db,
    BACKUPS: local.bucket,
    EMAIL: { send: vi.fn() } as unknown as SendEmail,
    ORIGIN: "https://offroast.example",
    RP_ID: "localhost",
    SIGN_IN_LIMITER: { limit: async () => ({ success: true }) } as RateLimit,
    EMAIL_LIMITER: { limit: async () => ({ success: true }) } as RateLimit,
    VERIFY_LIMITER: { limit: async () => ({ success: true }) } as RateLimit,
    MAIL_FROM: "app@example.com",
    APPLE_APP_IDS: "TEAM.app",
  };
  return (path: string, init: RequestInit & { json?: unknown } = {}) => {
    const { json, ...rest } = init;
    const headers = new Headers(rest.headers);
    headers.set("Authorization", `Bearer ${token}`);
    headers.set("x-client-date", TODAY);
    if (json !== undefined) headers.set("Content-Type", "application/json");
    const request = new Request(`https://offroast.example/api/v1${path}`, {
      ...rest,
      headers,
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
    return handleApi(
      request,
      env,
      (userId) => {
        const base = dataContext(env, userId);
        return {
          ...base,
          today: () => TODAY,
          images: scrape ? { ...base.images, scrape } : base.images,
        };
      },
      (work) => deferred.push(work),
    );
  };
}

describe("mutation handler D1 round-trip budgets", () => {
  test("all 7 mutation handlers execute at most 2 sequential D1 calls", async () => {
    await updateSettings(local.db, OWNER_ID, { coffee_name_enabled: false });

    // Seed an existing order and bags
    const seedOrderBag = await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Seed Order Bag",
        roaster: "Sey",
        origin: "Ethiopia",
        amount_g: 250,
        roast_date: "2026-12-01",
        tasting_notes: ["Jasmine", "Plums", "Plum"],
        order: {
          kind: "new",
          seller: "Sey",
          subscription_id: null,
          ordered_on: "2026-12-01",
          shipping_cents: 0,
          tax_cents: 0,
          discount_cents: 0,
          total_cents: 2400,
        },
      }),
      TODAY,
    );
    const bag = await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Kamwangi",
        roaster: "Tim Wendelboe",
        origin: "Kenya",
        amount_g: 250,
        roast_date: "2026-12-05",
        product_url: "https://roaster.example/old",
        tasting_notes: ["Plums", "Blackcurrant"],
      }),
      TODAY,
    );
    await local.db
      .prepare("UPDATE bags SET image_key = ? WHERE id = ?")
      .bind("users/1/images/bags/old.jpg", bag.id)
      .run();

    // 1. bags.update — state toggle
    {
      const spy = spyDb(local.db);
      const updated = await definitions.bags.update.handler(
        definitions.bags.update.input.parse({ id: bag.id, state: "open" }),
        makeCtx(spy.db),
      );
      expect(spy.log.stages).toBeLessThanOrEqual(2);
      expect(spy.log.roundTrips).toBeLessThanOrEqual(2);
      expect(updated.state).toBe("open");
      expect(updated.opened_on).toBe(TODAY);
      expect(updated.previous).toEqual({ state: "sealed", opened_on: null, emptied_on: null });
    }

    // 2. bags.update — full patch with product_url, empty name, and existing order
    {
      const scrape = vi.fn(async () => ({ ok: false as const, reason: "stubbed" }));
      const deferred: Promise<unknown>[] = [];
      const spy = spyDb(local.db);
      const updated = await definitions.bags.update.handler(
        definitions.bags.update.input.parse({
          id: bag.id,
          name: "",
          product_url: "https://roaster.example/new",
          order: { kind: "existing", id: seedOrderBag.order_id! },
        }),
        makeCtx(spy.db, scrape, deferred),
      );
      expect(spy.log.stages).toBeLessThanOrEqual(2);
      expect(spy.log.roundTrips).toBeLessThanOrEqual(2);
      expect(updated.name).toBe("");
      expect(updated.product_url).toBe("https://roaster.example/new");
      expect(updated.order_id).toBe(seedOrderBag.order_id);
      expect(deferred).toHaveLength(1);
      expect(scrape).toHaveBeenCalledWith(
        spy.db,
        OWNER_ID,
        bag.id,
        "https://roaster.example/new",
        "users/1/images/bags/old.jpg",
        { productUrl: "https://roaster.example/new", imageKey: "users/1/images/bags/old.jpg" },
      );
      await Promise.all(deferred);
    }

    // 3. bags.freeze
    {
      const spy = spyDb(local.db);
      const frozen = await definitions.bags.freeze.handler(
        definitions.bags.freeze.input.parse({ id: bag.id, today: "2026-12-10" }),
        makeCtx(spy.db),
      );
      expect(spy.log.stages).toBeLessThanOrEqual(2);
      expect(spy.log.roundTrips).toBeLessThanOrEqual(2);
      expect(frozen.state).toBe("frozen");
      expect(frozen.freezes).toHaveLength(1);
    }

    // 4. bags.thaw
    {
      const spy = spyDb(local.db);
      const thawed = await definitions.bags.thaw.handler(
        definitions.bags.thaw.input.parse({ id: bag.id, today: "2026-12-15" }),
        makeCtx(spy.db),
      );
      expect(spy.log.stages).toBeLessThanOrEqual(2);
      expect(spy.log.roundTrips).toBeLessThanOrEqual(2);
      expect(thawed.state).toBe("open");
      expect(thawed.freezes[0].ended_on).toBe("2026-12-15");
    }

    // 5. bags.editFreeze
    {
      const current = await getBag(local.db, OWNER_ID, bag.id, TODAY);
      const freezeId = current.freezes[0].id;
      const spy = spyDb(local.db);
      const edited = await definitions.bags.editFreeze.handler(
        definitions.bags.editFreeze.input.parse({
          id: freezeId,
          started_on: "2026-12-11",
          ended_on: "2026-12-16",
        }),
        makeCtx(spy.db),
      );
      expect(spy.log.stages).toBeLessThanOrEqual(2);
      expect(spy.log.roundTrips).toBeLessThanOrEqual(2);
      expect(edited.freezes[0].started_on).toBe("2026-12-11");
      expect(edited.freezes[0].ended_on).toBe("2026-12-16");
    }

    // 6. options.merge (tasting_note)
    const plums = seedOrderBag.tasting_notes.find((t) => t.name === "Plums")!;
    const plum = seedOrderBag.tasting_notes.find((t) => t.name === "Plum")!;
    let undo!: MergeUndo;
    {
      const spy = spyDb(local.db);
      const merged = await definitions.options.merge.handler(
        definitions.options.merge.input.parse({ table: "tags", id: plums.id, into: plum.id }),
        makeCtx(spy.db),
      );
      expect(spy.log.stages).toBeLessThanOrEqual(2);
      expect(spy.log.roundTrips).toBeLessThanOrEqual(2);
      expect(merged.moved).toBe(2);
      expect(merged.undo.added).toEqual([bag.id]);
      expect(merged.undo.bags.sort((a, b) => a - b)).toEqual([seedOrderBag.id, bag.id].sort((a, b) => a - b));
      expect(merged.undo.positions).toHaveLength(2);
      undo = merged.undo;
    }

    // 7. options.undoMerge
    {
      const spy = spyDb(local.db);
      const res = await definitions.options.undoMerge.handler(
        definitions.options.undoMerge.input.parse(undo),
        makeCtx(spy.db),
      );
      expect(spy.log.stages).toBeLessThanOrEqual(2);
      expect(spy.log.roundTrips).toBeLessThanOrEqual(2);
      expect(res).toEqual({ ok: true });

      const restoredBag = await getBag(local.db, OWNER_ID, bag.id, TODAY);
      expect(restoredBag.tasting_notes.map((t) => t.name)).toEqual(["Plums", "Blackcurrant"]);
      const restoredSeed = await getBag(local.db, OWNER_ID, seedOrderBag.id, TODAY);
      expect(restoredSeed.tasting_notes.map((t) => t.name)).toEqual(["Jasmine", "Plums", "Plum"]);
    }
  });

  test("all 7 mutations execute in at most 4 total sequential D1 round trips via handleApi", async () => {
    await updateSettings(local.db, OWNER_ID, { coffee_name_enabled: false });

    const seedOrderBag = await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Order Host",
        roaster: "Sey",
        origin: "Ethiopia",
        amount_g: 250,
        roast_date: "2026-12-01",
        tasting_notes: ["Jasmine", "Plums", "Plum"],
        order: {
          kind: "new",
          seller: "Sey",
          subscription_id: null,
          ordered_on: "2026-12-01",
          shipping_cents: 0,
          tax_cents: 0,
          discount_cents: 0,
          total_cents: 2400,
        },
      }),
      TODAY,
    );
    const bag = await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Worka",
        roaster: "Sey",
        origin: "Ethiopia",
        amount_g: 250,
        roast_date: "2026-12-05",
        tasting_notes: ["Plums", "Peach"],
      }),
      TODAY,
    );

    // 1. PATCH /bags/:id — state toggle
    {
      const spy = spyDb(local.db);
      const res = await makeApi(spy.db)(`/bags/${bag.id}`, {
        method: "PATCH",
        json: { state: "open" },
      });
      expect(res.status).toBe(200);
      expect(spy.log.stages).toBe(4);
      expect(spy.log.roundTrips).toBe(4);
    }

    // 2. PATCH /bags/:id — full patch with product_url, empty name, and existing order
    {
      let finishScrape!: () => void;
      const scrapeGate = new Promise<void>((resolve) => {
        finishScrape = resolve;
      });
      const scrape = vi.fn(async () => {
        await scrapeGate;
        return { ok: false as const, reason: "stubbed" };
      });
      const deferred: Promise<unknown>[] = [];
      const spy = spyDb(local.db);
      const res = await makeApi(
        spy.db,
        scrape,
        deferred,
      )(`/bags/${bag.id}`, {
        method: "PATCH",
        json: {
          name: "",
          product_url: "https://roaster.example/worka",
          order: { kind: "existing", id: seedOrderBag.order_id! },
        },
      });
      expect(res.status).toBe(200);
      expect(spy.log.stages).toBe(4);
      expect(spy.log.roundTrips).toBe(4);
      finishScrape();
      await Promise.all(deferred);
    }

    // 3. POST /bags/:id/freeze
    {
      const spy = spyDb(local.db);
      const res = await makeApi(spy.db)(`/bags/${bag.id}/freeze`, {
        method: "POST",
        json: { today: "2026-12-10" },
      });
      expect(res.status).toBe(200);
      expect(spy.log.stages).toBe(4);
      expect(spy.log.roundTrips).toBe(4);
    }

    // 4. POST /bags/:id/thaw
    {
      const spy = spyDb(local.db);
      const res = await makeApi(spy.db)(`/bags/${bag.id}/thaw`, {
        method: "POST",
        json: { today: "2026-12-15" },
      });
      expect(res.status).toBe(200);
      expect(spy.log.stages).toBe(4);
      expect(spy.log.roundTrips).toBe(4);
    }

    // 5. PATCH /freezes/:id
    {
      const current = await getBag(local.db, OWNER_ID, bag.id, TODAY);
      const freezeId = current.freezes[0].id;
      const spy = spyDb(local.db);
      const res = await makeApi(spy.db)(`/freezes/${freezeId}`, {
        method: "PATCH",
        json: { started_on: "2026-12-11", ended_on: "2026-12-16" },
      });
      expect(res.status).toBe(200);
      expect(spy.log.stages).toBe(4);
      expect(spy.log.roundTrips).toBe(4);
    }

    // 6. POST /options/tags/:id/merge
    const plums = seedOrderBag.tasting_notes.find((t) => t.name === "Plums")!;
    const plum = seedOrderBag.tasting_notes.find((t) => t.name === "Plum")!;
    let undo!: MergeUndo;
    {
      const spy = spyDb(local.db);
      const res = await makeApi(spy.db)(`/options/tags/${plums.id}/merge`, {
        method: "POST",
        json: { into: plum.id },
      });
      expect(res.status).toBe(200);
      expect(spy.log.stages).toBe(4);
      expect(spy.log.roundTrips).toBe(4);
      const body = (await res.json()) as { moved: number; undo: MergeUndo };
      expect(body.moved).toBe(2);
      undo = body.undo;
    }

    // 7. POST /options/undo-merge
    {
      const spy = spyDb(local.db);
      const res = await makeApi(spy.db)("/options/undo-merge", {
        method: "POST",
        json: undo,
      });
      expect(res.status).toBe(200);
      expect(spy.log.stages).toBe(4);
      expect(spy.log.roundTrips).toBe(4);
    }
  });

  test("bags.update enforces coffee_name_enabled and order checks in a single pre-read batch", async () => {
    const bag = await createBag(
      local.db,
      OWNER_ID,
      makeBag({ name: "Named Bag", origin: "Kenya", amount_g: 250 }),
      TODAY,
    );

    // coffee_name_enabled defaults to on -> clearing name throws BAD_REQUEST in 1 round trip
    const nameSpy = spyDb(local.db);
    await expect(
      definitions.bags.update.handler(
        definitions.bags.update.input.parse({ id: bag.id, name: "" }),
        makeCtx(nameSpy.db),
      ),
    ).rejects.toThrow("Give the bag a name.");
    expect(nameSpy.log.roundTrips).toBe(1);

    // Missing order throws NOT_FOUND in 1 round trip
    const orderSpy = spyDb(local.db);
    await expect(
      definitions.bags.update.handler(
        definitions.bags.update.input.parse({ id: bag.id, order: { kind: "existing", id: 999999 } }),
        makeCtx(orderSpy.db),
      ),
    ).rejects.toThrow("Order not found.");
    expect(orderSpy.log.roundTrips).toBe(1);
  });

  test("freezeBag and thawBag still throw conflict on optimistic concurrency mismatch", async () => {
    const bag = await createBag(
      local.db,
      OWNER_ID,
      makeBag({ name: "Race Bag", amount_g: 250, roast_date: "2026-12-01" }),
      TODAY,
    );

    // Simulate state changing between pre-read and write batch during freezeBag
    let intercepted = false;
    const raceFreezeDb = new Proxy(local.db, {
      get(target, prop, receiver) {
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            if (intercepted) {
              await target.prepare("UPDATE bags SET state = 'open' WHERE id = ?").bind(bag.id).run();
            } else {
              intercepted = true;
            }
            return target.batch(stmts);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    await expect(freezeBag(raceFreezeDb, OWNER_ID, bag.id, TODAY)).rejects.toThrow("This bag changed while freezing.");

    // Now freeze cleanly, then simulate state changing between pre-read and write batch during thawBag
    await freezeBag(local.db, OWNER_ID, bag.id, "2026-12-10");
    const raceThawDb = new Proxy(local.db, {
      get(target, prop, receiver) {
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            await target.prepare("UPDATE bags SET state = 'open' WHERE id = ?").bind(bag.id).run();
            return target.batch(stmts);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
    await expect(thawBag(raceThawDb, OWNER_ID, bag.id, TODAY)).rejects.toThrow("This bag changed while thawing.");
  });
});
