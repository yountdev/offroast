import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag, loadCollection, updateBag } from "../src/lib/db/bags";
import { addNote } from "../src/lib/db/notes";
import * as bagTitleModule from "../src/shared/bag-title";
import { bagCreate } from "../src/shared/schemas";
import { loadBoard } from "../src/views/Board";
import { loadHistory } from "../src/views/History";
import { loadQueue } from "../src/views/Queue";
import { localD1 } from "./helpers/d1";

const TODAY = "2026-12-25";

const makeBag = (input: Record<string, unknown>) => {
  const { today: _today, ...bag } = bagCreate.parse(input);
  return bag;
};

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

let local: Awaited<ReturnType<typeof localD1>>;
beforeAll(async () => {
  local = await localD1();
}, 60_000);
afterAll(() => local?.dispose());
beforeEach(async () => {
  await local.reset();
});

describe("loadHistory and loadCollection sort modes", () => {
  it("runs 4 D1 statements without search and 5 with search", async () => {
    const bag = await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Worka",
        roaster: "Sey",
        origin: "Ethiopia",
        region: "Gedeb",
        producer: "Worka Cooperative",
        processing: ["Washed"],
        varietals: ["Heirloom"],
        tasting_notes: ["Jasmine"],
        roast_date: "2026-12-10",
      }),
      TODAY,
    );
    await addNote(local.db, OWNER_ID, bag.id, "Sweet jasmine finish");

    const plainSpy = spyDb(local.db);
    const plain = await loadHistory(plainSpy.db, OWNER_ID, TODAY, "");
    expect(plainSpy.log.statements).toHaveLength(4);
    expect(plainSpy.log.batchCalls).toBe(1);
    expect(plainSpy.log.unbatchedCalls).toBe(0);
    expect(plain.inNotes.size).toBe(0);

    const searchSpy = spyDb(local.db);
    const searched = await loadHistory(searchSpy.db, OWNER_ID, TODAY, "?q=jasmine");
    expect(searchSpy.log.statements).toHaveLength(5);
    expect(searchSpy.log.batchCalls).toBe(1);
    expect(searchSpy.log.unbatchedCalls).toBe(1);
    expect([...searched.inNotes]).toEqual([bag.id]);
  });

  it("derives deduplicated, sorted options from bags, omitting zero-bag items and farms, and merges spellings", async () => {
    // Seed bags with overlapping roasters, origins, tags, and spelling variations.
    const b1 = await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Lot 1",
        roaster: "Sey",
        origin: "Colombia",
        region: "huila",
        producer: "el paraiso",
        farm: "Finca Unused",
        processing: ["Washed"],
        varietals: ["Pink Bourbon"],
        tasting_notes: ["Peach", "Jasmine"],
        roast_date: "2026-12-10",
      }),
      TODAY,
    );
    await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Lot 2",
        roaster: "April",
        origin: "Ethiopia",
        region: "Huila",
        producer: "El Paraiso",
        processing: ["Natural", "Washed"],
        varietals: ["SL28"],
        tasting_notes: ["Bergamot", "Peach"],
        roast_date: "2026-12-15",
      }),
      TODAY,
    );
    await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Lot 3",
        roaster: "Sey",
        origin: "Colombia",
        region: "huila",
        producer: "Finca La Pradera",
        processing: ["Honey"],
        varietals: ["Pink Bourbon"],
        tasting_notes: ["Jasmine"],
        roast_date: "2026-12-18",
      }),
      TODAY,
    );
    // Create and then detach a bag's roaster, origin, and tags to leave zero-bag rows in DB.
    const unused = await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Detached",
        roaster: "Ghost Roaster",
        origin: "Ghost Origin",
        processing: ["Ghost Process"],
        varietals: ["Ghost Varietal"],
        tasting_notes: ["Ghost Note"],
        roast_date: "2026-12-12",
      }),
      TODAY,
    );
    await updateBag(
      local.db,
      OWNER_ID,
      { id: unused.id, roaster: null, origin: null, processing: [], varietals: [], tasting_notes: [] },
      TODAY,
    );

    const { options } = await loadHistory(local.db, OWNER_ID, TODAY, "");

    expect("farms" in options).toBe(false);
    expect(options.roasters.map((r) => r.name)).toEqual(["April", "Sey"]);
    expect(options.origins.map((o) => o.name)).toEqual(["Colombia", "Ethiopia"]);
    expect(options.tags.filter((t) => t.kind === "processing").map((t) => t.name)).toEqual(["Honey", "Natural", "Washed"]);
    expect(options.tags.filter((t) => t.kind === "varietal").map((t) => t.name)).toEqual(["Pink Bourbon", "SL28"]);
    expect(options.tags.filter((t) => t.kind === "tasting_note").map((t) => t.name)).toEqual(["Bergamot", "Jasmine", "Peach"]);
    // "huila" (2) beats "Huila" (1) by frequency.
    expect(options.regions).toEqual([{ name: "huila", bags: 3 }]);
    // "El Paraiso" (1) ties "el paraiso" (1); binary order favors capital "El Paraiso".
    expect(options.producers).toEqual([
      { name: "El Paraiso", bags: 2 },
      { name: "Finca La Pradera", bags: 1 },
    ]);
    // Verify IDs are preserved for roaster/origin/tag filters.
    expect(options.roasters.find((r) => r.name === "Sey")?.id).toBe(b1.roaster?.id);
  });

  it("supports sort: 'none', 'roastDate', and default 'daysRested' in loadCollection", async () => {
    await createBag(local.db, OWNER_ID, makeBag({ name: "Newest", roast_date: "2026-12-20", state: "sealed" }), TODAY);
    await createBag(local.db, OWNER_ID, makeBag({ name: "Oldest", roast_date: "2026-12-01", state: "open" }), TODAY);
    await createBag(local.db, OWNER_ID, makeBag({ name: "Middle", roast_date: "2026-12-10", state: "sealed" }), TODAY);

    const titleSpy = vi.spyOn(bagTitleModule, "bagTitle");

    titleSpy.mockClear();
    const unsorted = await loadCollection(local.db, OWNER_ID, TODAY, "all", { sort: "none" });
    expect(titleSpy).not.toHaveBeenCalled();
    expect(unsorted.bags).toHaveLength(3);

    titleSpy.mockClear();
    const byDays = await loadCollection(local.db, OWNER_ID, TODAY, "all");
    expect(titleSpy).toHaveBeenCalledTimes(3);
    expect(byDays.bags.map((b) => b.name)).toEqual(["Oldest", "Middle", "Newest"]);

    titleSpy.mockClear();
    const byRoast = await loadCollection(local.db, OWNER_ID, TODAY, "all", { sort: "roastDate" });
    expect(titleSpy).toHaveBeenCalledTimes(3);
    expect(byRoast.bags.map((b) => b.name)).toEqual(["Newest", "Middle", "Oldest"]);

    // Board and Queue still use default daysRested order.
    const board = await loadBoard(local.db, OWNER_ID, TODAY);
    expect(board.bags.map((b) => b.name)).toEqual(["Oldest", "Middle", "Newest"]);
    const queue = await loadQueue(local.db, OWNER_ID, TODAY);
    expect(queue.onHand.map((b) => b.name)).toEqual(["Oldest", "Middle", "Newest"]);

    titleSpy.mockRestore();
  });
});
