import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag, listBags, loadCollection, updateBagForAction, type Bag } from "../src/lib/db/bags";
import { addNote, textContainsSql } from "../src/lib/db/notes";
import { updateSettings } from "../src/lib/db/stats";
import * as bagTitleModule from "../src/shared/bag-title";
import { composedBagTitle } from "../src/shared/bag-title";
import { BAG_STATES, CAFFEINE_LEVELS, readFamily } from "../src/shared/enums";
import { ROAST_LEVELS } from "../src/shared/rest-window";
import { bagCreate } from "../src/shared/schemas";
import { sameText } from "../src/shared/text-values";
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
  it("runs bounded D1 batches: 1 when unfiltered or empty, 2 when filtered with matches, and scopes note search to matching bags", async () => {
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
    expect(plainSpy.log.batchCalls).toBe(1);
    expect(plainSpy.log.unbatchedCalls).toBe(0);
    expect(plainSpy.log.statements.filter((s) => s.includes("LIMIT ? OFFSET ?")).length).toBeGreaterThanOrEqual(3);
    expect(plainSpy.log.statements.some((s) => s.includes("bag_notes"))).toBe(false);
    expect(plain.inNotes.size).toBe(0);

    const searchSpy = spyDb(local.db);
    const searched = await loadHistory(searchSpy.db, OWNER_ID, TODAY, "?q=jasmine");
    expect(searchSpy.log.batchCalls).toBe(2);
    expect(searchSpy.log.unbatchedCalls).toBe(0);
    expect(searchSpy.log.statements.some((s) => s.includes("bag_notes"))).toBe(true);
    expect([...searched.inNotes]).toEqual([bag.id]);

    const emptySpy = spyDb(local.db);
    const empty = await loadHistory(emptySpy.db, OWNER_ID, TODAY, "?q=does-not-match-anything");
    expect(emptySpy.log.batchCalls).toBe(1);
    expect(emptySpy.log.unbatchedCalls).toBe(0);
    expect(empty.bags).toEqual([]);
    expect(empty.inNotes.size).toBe(0);
  });

  it("hydrates filtered history pages by bound bag IDs without re-embedding SELECT b.id FROM bags", async () => {
    const bag1 = await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Worka Jasmine",
        roaster: "Sey",
        origin: "Ethiopia",
        processing: ["Washed"],
        varietals: ["Heirloom"],
        tasting_notes: ["Jasmine", "Bergamot"],
        roast_date: "2026-12-20",
      }),
      TODAY,
    );
    const bag2 = await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Gedeb Lot",
        roaster: "April",
        origin: "Ethiopia",
        processing: ["Natural"],
        varietals: ["SL28"],
        tasting_notes: ["Peach", "Jasmine"],
        roast_date: "2026-12-10",
      }),
      TODAY,
    );
    await local.db.batch([
      local.db
        .prepare(
          "INSERT INTO freezes (user_id, bag_id, started_on, ended_on, state_before) VALUES (?, ?, '2026-12-22', '2026-12-24', 'sealed')",
        )
        .bind(OWNER_ID, bag1.id),
      local.db
        .prepare(
          "INSERT INTO freezes (user_id, bag_id, started_on, ended_on, state_before) VALUES (?, ?, '2026-12-12', '2026-12-14', 'sealed')",
        )
        .bind(OWNER_ID, bag2.id),
    ]);
    await addNote(local.db, OWNER_ID, bag1.id, "Fragrant jasmine tea");
    await addNote(local.db, OWNER_ID, bag2.id, "Sweet jasmine finish");

    const captured: { sql: string; params: unknown[] }[] = [];
    const traceParams = (raw: D1Database): D1Database => {
      const meta = new WeakMap<object, { sql: string; params: unknown[] }>();
      const wrapStmt = (stmt: D1PreparedStatement, sql: string, params: unknown[]): D1PreparedStatement => {
        meta.set(stmt, { sql, params });
        return new Proxy(stmt, {
          get(target, prop, receiver) {
            if (prop === "bind") return (...args: unknown[]) => wrapStmt(target.bind(...args), sql, args);
            if (prop === "__raw") return target;
            return Reflect.get(target, prop, receiver);
          },
        });
      };
      return new Proxy(raw, {
        get(target, prop, receiver) {
          if (prop === "prepare") return (sql: string) => wrapStmt(target.prepare(sql), sql, []);
          if (prop === "batch") {
            return (stmts: D1PreparedStatement[]) => {
              const unwrapped = stmts.map((s) => {
                const rawStmt = (s as unknown as { __raw?: D1PreparedStatement }).__raw ?? s;
                const entry = meta.get(rawStmt);
                if (entry) captured.push(entry);
                return rawStmt;
              });
              return target.batch(unwrapped);
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
    };

    const traced = traceParams(local.db);
    const searched = await loadHistory(traced, OWNER_ID, TODAY, "?q=jasmine", 1);
    expect(searched.bags.map((b) => b.id)).toEqual([bag1.id]);
    expect(searched.bags[0].tasting_notes.map((t) => t.name)).toEqual(["Jasmine", "Bergamot"]);
    expect(searched.bags[0].freezes).toHaveLength(1);
    expect([...searched.inNotes]).toEqual([bag1.id]);

    const isHydrationQuery = (sql: string) =>
      /^SELECT bt\.bag_id\b/i.test(sql.trim()) ||
      /\bFROM freezes\b/i.test(sql) ||
      /^SELECT DISTINCT bn\.bag_id FROM bag_notes bn\b/i.test(sql.trim());

    const hydrationQueries = captured.filter((c) => isHydrationQuery(c.sql));
    expect(hydrationQueries).toHaveLength(3);

    for (const stmt of hydrationQueries) {
      expect(stmt.sql).not.toMatch(/SELECT\s+b\.id\s+FROM\s+bags\b/i);
      expect(stmt.sql).toMatch(/\bIN\s*\(\?(?:,\s*\?)*\)/i);

      const { results } = await local.db
        .prepare(`EXPLAIN QUERY PLAN ${stmt.sql}`)
        .bind(...stmt.params)
        .all<{ detail: string }>();
      const plan = results.map((r) => r.detail).join("\n");
      expect(plan).not.toMatch(/LIST SUBQUERY/i);
      expect(plan).not.toMatch(/CORRELATED/i);
    }

    // Out-of-range page clamping must clamp before hydrating child rows (only 1 hydration batch for the clamped page).
    captured.length = 0;
    const clamped = await loadHistory(traced, OWNER_ID, TODAY, "?q=jasmine&page=99", 1);
    expect(clamped.page).toBe(2);
    expect(clamped.bags.map((b) => b.id)).toEqual([bag2.id]);
    expect(clamped.bags[0].tasting_notes.map((t) => t.name)).toEqual(["Peach", "Jasmine"]);
    expect(clamped.bags[0].freezes).toHaveLength(1);
    expect([...clamped.inNotes]).toEqual([bag2.id]);

    const clampedHydrationQueries = captured.filter((c) => isHydrationQuery(c.sql));
    expect(clampedHydrationQueries).toHaveLength(3);
    for (const stmt of clampedHydrationQueries) {
      expect(stmt.sql).not.toMatch(/SELECT\s+b\.id\s+FROM\s+bags\b/i);
    }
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
    await updateBagForAction(
      local.db,
      OWNER_ID,
      { id: unused.id, roaster: null, origin: null, processing: [], varietals: [], tasting_notes: [] },
      TODAY,
    );

    const { options } = await loadHistory(local.db, OWNER_ID, TODAY, "");

    expect("farms" in options).toBe(false);
    expect(options.roasters.map((r) => r.name)).toEqual(["April", "Sey"]);
    expect(options.origins.map((o) => o.name)).toEqual(["Colombia", "Ethiopia"]);
    expect(options.tags.filter((t) => t.kind === "processing").map((t) => t.name)).toEqual([
      "Honey",
      "Natural",
      "Washed",
    ]);
    expect(options.tags.filter((t) => t.kind === "varietal").map((t) => t.name)).toEqual(["Pink Bourbon", "SL28"]);
    expect(options.tags.filter((t) => t.kind === "tasting_note").map((t) => t.name)).toEqual([
      "Bergamot",
      "Jasmine",
      "Peach",
    ]);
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
    expect(board.isNew).toBeUndefined();
    const queue = await loadQueue(local.db, OWNER_ID, TODAY);
    expect(queue.onHand.map((b) => b.name)).toEqual(["Oldest", "Middle", "Newest"]);

    titleSpy.mockRestore();
  });

  it("sets isNew on loadBoard only when the user has zero bags total", async () => {
    const fresh = await loadBoard(local.db, OWNER_ID, TODAY);
    expect(fresh.bags).toEqual([]);
    expect(fresh.isNew).toBe(true);

    await createBag(
      local.db,
      OWNER_ID,
      makeBag({ name: "Finished Bag", state: "empty", roast_date: "2026-03-01" }),
      TODAY,
    );
    const returning = await loadBoard(local.db, OWNER_ID, TODAY);
    expect(returning.bags).toEqual([]);
    expect(returning.isNew).toBeUndefined();
  });

  it("matches the reference JavaScript filter logic across all 11 filters, accented text, composed titles, and notes", async () => {
    const b1 = await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Worka Sakaro",
        state: "sealed",
        caffeine: "regular",
        roast_level: "light",
        roaster: "Sey",
        origin: "Ethiopia",
        region: "Gedeb",
        producer: "Worka Cooperative",
        farm: "Sakaro Station",
        amount_g: 250,
        processing: ["Washed"],
        varietals: ["Heirloom"],
        tasting_notes: ["Jasmine", "Bergamot"],
        roast_date: "2026-12-20",
      }),
      TODAY,
    );
    const b2 = await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "",
        state: "open",
        caffeine: "decaf",
        roast_level: "medium",
        roaster: "April",
        origin: "Colombia",
        region: "Huilá",
        producer: "José Café",
        farm: "Finca El Paraíso",
        amount_g: 300,
        processing: [],
        varietals: [],
        tasting_notes: ["Black tea", "Peach"],
        roast_date: "2026-12-15",
      }),
      TODAY,
    );
    await local.db.prepare("UPDATE tags SET family = 'blue' WHERE name = 'Black tea'").run();
    const b3 = await createBag(
      local.db,
      OWNER_ID,
      makeBag({
        name: "Pink Lot",
        state: "empty",
        caffeine: "low_caf",
        roast_level: "dark",
        roaster: "Sey",
        origin: "Colombia",
        region: "huilá",
        producer: "JOSÉ CAFÉ",
        amount_g: 200,
        processing: ["Natural", "Anaerobic"],
        varietals: ["Pink Bourbon"],
        tasting_notes: ["Raspberry"],
        roast_date: "2026-12-10",
      }),
      TODAY,
    );
    await addNote(local.db, OWNER_ID, b1.id, "Dialed at 93C, silky Zürich café finish");
    await addNote(local.db, OWNER_ID, b3.id, "Great as espresso");

    const all = await listBags(local.db, OWNER_ID, {}, TODAY);

    const jsFilter = async (search: string, showRoastLevel = true) => {
      const params = new URLSearchParams(search);
      const num = (key: string) => {
        const n = Number(params.get(key));
        return Number.isInteger(n) && n > 0 ? n : null;
      };
      const text = (key: string) => (params.get(key) ?? "").trim() || null;
      const q = (params.get("q") ?? "").trim();
      const qLower = q.toLocaleLowerCase();
      const inNotes = q
        ? await (async () => {
            const match = textContainsSql("body", q);
            const { results } = await local.db
              .prepare(`SELECT DISTINCT bag_id FROM bag_notes WHERE user_id = ? AND ${match.sql}`)
              .bind(OWNER_ID, ...match.params)
              .all<{ bag_id: number }>();
            return new Set(results.map((r) => r.bag_id));
          })()
        : new Set<number>();
      const state = BAG_STATES.find((s) => s === params.get("state")) ?? null;
      const caffeine = CAFFEINE_LEVELS.find((c) => c === params.get("caffeine")) ?? null;
      const level = showRoastLevel ? (ROAST_LEVELS.find((l) => l === params.get("level")) ?? null) : null;
      const family = readFamily(params.get("family"));
      const roaster = num("roaster");
      const origin = num("origin");
      const region = text("region");
      const producer = text("producer");
      const processing = num("processing");
      const varietal = num("varietal");
      const note = num("note");

      const matchesQuery = (b: Bag) =>
        !qLower ||
        b.name.toLocaleLowerCase().includes(qLower) ||
        composedBagTitle(b).toLocaleLowerCase().includes(qLower) ||
        (b.roaster?.name.toLocaleLowerCase().includes(qLower) ?? false) ||
        (b.origin?.name.toLocaleLowerCase().includes(qLower) ?? false) ||
        [b.region, b.producer, b.farm].some((v) => v?.toLocaleLowerCase().includes(qLower)) ||
        b.processing.some((t) => t.name.toLocaleLowerCase().includes(qLower)) ||
        b.varietals.some((t) => t.name.toLocaleLowerCase().includes(qLower)) ||
        b.tasting_notes.some((t) => t.name.toLocaleLowerCase().includes(qLower)) ||
        inNotes.has(b.id);

      return all.filter(
        (b) =>
          matchesQuery(b) &&
          (!state || b.state === state) &&
          (!caffeine || b.caffeine === caffeine) &&
          (!level || b.roast_level === level) &&
          (!family || b.tasting_notes.some((t) => t.family === family)) &&
          (!roaster || b.roaster?.id === roaster) &&
          (!origin || b.origin?.id === origin) &&
          (!region || sameText(b.region, region)) &&
          (!producer || sameText(b.producer, producer)) &&
          (!processing || b.processing.some((t) => t.id === processing)) &&
          (!varietal || b.varietals.some((t) => t.id === varietal)) &&
          (!note || b.tasting_notes.some((t) => t.id === note)),
      );
    };

    const cases = [
      "",
      "?state=sealed",
      "?state=empty",
      "?caffeine=decaf",
      "?caffeine=low_caf",
      "?level=light",
      "?family=blue",
      "?family=pink",
      `?roaster=${b1.roaster!.id}`,
      `?origin=${b2.origin!.id}`,
      "?region=HUILÁ",
      "?region=gedeb",
      "?producer=josé%20café",
      `?processing=${b1.processing[0].id}`,
      `?varietal=${b3.varietals[0].id}`,
      `?note=${b1.tasting_notes[0].id}`,
      "?q=washed%20ethiopia",
      "?q=colombia%2C%20huil%C3%A1",
      "?q=z%C3%BCrich%20caf%C3%A9",
      "?q=para%C3%ADso",
      "?q=espresso",
      `?state=empty&q=espresso`,
      `?state=sealed&q=espresso`,
      `?roaster=${b1.roaster!.id}&origin=${b3.origin!.id}&region=huil%C3%A1`,
    ];

    for (const search of cases) {
      const expected = await jsFilter(search, true);
      const actual = await loadHistory(local.db, OWNER_ID, TODAY, search);
      expect(actual.bags.map((b) => b.id).sort(), search).toEqual(expected.map((b) => b.id).sort());
      expect(actual.filteredCount, search).toBe(expected.length);
      expect(actual.totalCount, search).toBe(all.length);
      expect(actual.totalGrams, search).toBe(expected.reduce((s, b) => s + b.amount_g, 0));
      expect(actual.gramsOnHand, search).toBe(
        expected.filter((b) => b.state !== "empty").reduce((s, b) => s + b.amount_g, 0),
      );
    }

    // When show_roast_level is disabled, ?level= is ignored just like History.svelte.
    await updateSettings(local.db, OWNER_ID, { show_roast_level: false });
    const withDisabledLevel = await loadHistory(local.db, OWNER_ID, TODAY, "?level=light");
    expect(withDisabledLevel.filteredCount).toBe(all.length);
    expect(withDisabledLevel.bags).toHaveLength(all.length);
  });

  it("paginates deterministically, clamps out-of-range pages, and keeps totals accurate across pages", async () => {
    for (let i = 1; i <= 7; i++) {
      await createBag(
        local.db,
        OWNER_ID,
        makeBag({
          name: `Bag ${i}`,
          state: i <= 2 ? "empty" : "sealed",
          amount_g: 100 * i,
          roast_date: `2026-12-${String(i).padStart(2, "0")}`,
        }),
        TODAY,
      );
    }

    const p1 = await loadHistory(local.db, OWNER_ID, TODAY, "?page=1", 3);
    const p2 = await loadHistory(local.db, OWNER_ID, TODAY, "?page=2", 3);
    const p3 = await loadHistory(local.db, OWNER_ID, TODAY, "?page=3", 3);
    const clamped = await loadHistory(local.db, OWNER_ID, TODAY, "?page=99", 3);

    expect(p1.bags.map((b) => b.name)).toEqual(["Bag 7", "Bag 6", "Bag 5"]);
    expect(p2.bags.map((b) => b.name)).toEqual(["Bag 4", "Bag 3", "Bag 2"]);
    expect(p3.bags.map((b) => b.name)).toEqual(["Bag 1"]);
    expect(clamped.page).toBe(3);
    expect(clamped.bags.map((b) => b.name)).toEqual(["Bag 1"]);

    for (const res of [p1, p2, p3, clamped]) {
      expect(res.totalCount).toBe(7);
      expect(res.filteredCount).toBe(7);
      expect(res.totalPages).toBe(3);
      expect(res.totalGrams).toBe(2800);
      expect(res.gramsOnHand).toBe(2500);
    }
  });

  it("reads far fewer D1 rows on a 500-bag dataset than loading the full archive", async () => {
    await local.db.batch([
      local.db.prepare("INSERT INTO roasters (user_id, name) VALUES (?, 'Sey')").bind(OWNER_ID),
      local.db.prepare("INSERT INTO roasters (user_id, name) VALUES (?, 'April')").bind(OWNER_ID),
      local.db.prepare("INSERT INTO origins (user_id, name) VALUES (?, 'Ethiopia')").bind(OWNER_ID),
      local.db.prepare("INSERT INTO origins (user_id, name) VALUES (?, 'Colombia')").bind(OWNER_ID),
      local.db.prepare("INSERT INTO tags (user_id, kind, name) VALUES (?, 'processing', 'Washed')").bind(OWNER_ID),
      local.db.prepare("INSERT INTO tags (user_id, kind, name) VALUES (?, 'varietal', 'Heirloom')").bind(OWNER_ID),
      local.db
        .prepare("INSERT INTO tags (user_id, kind, name, family) VALUES (?, 'tasting_note', 'Jasmine', 'pink')")
        .bind(OWNER_ID),
      local.db
        .prepare("INSERT INTO tags (user_id, kind, name, family) VALUES (?, 'tasting_note', 'Bergamot', 'yellow')")
        .bind(OWNER_ID),
    ]);
    const roasters = (
      await local.db
        .prepare("SELECT id FROM roasters WHERE user_id = ? ORDER BY id")
        .bind(OWNER_ID)
        .all<{ id: number }>()
    ).results.map((r) => r.id);
    const origins = (
      await local.db
        .prepare("SELECT id FROM origins WHERE user_id = ? ORDER BY id")
        .bind(OWNER_ID)
        .all<{ id: number }>()
    ).results.map((r) => r.id);
    const tagIds = (
      await local.db.prepare("SELECT id FROM tags WHERE user_id = ? ORDER BY id").bind(OWNER_ID).all<{ id: number }>()
    ).results.map((r) => r.id);

    const bagIds: number[] = [];
    for (let batchStart = 0; batchStart < 500; batchStart += 100) {
      const stmts: D1PreparedStatement[] = [];
      for (let i = batchStart; i < batchStart + 100; i++) {
        const year = 2022 + Math.floor(i / 100);
        const month = String((i % 12) + 1).padStart(2, "0");
        const day = String((i % 25) + 1).padStart(2, "0");
        stmts.push(
          local.db
            .prepare(
              "INSERT INTO bags (user_id, name, state, roaster_id, origin_id, amount_g, roast_date) VALUES (?, ?, ?, ?, ?, 250, ?)",
            )
            .bind(
              OWNER_ID,
              `Coffee ${i}`,
              i % 4 === 0 ? "sealed" : "empty",
              roasters[i % 2],
              origins[i % 2],
              `${year}-${month}-${day}`,
            ),
        );
      }
      const res = await local.db.batch(stmts);
      for (const r of res) bagIds.push(r.meta.last_row_id);
    }

    for (let batchStart = 0; batchStart < bagIds.length; batchStart += 50) {
      const childStmts: D1PreparedStatement[] = [];
      for (let idx = batchStart; idx < Math.min(batchStart + 50, bagIds.length); idx++) {
        const bagId = bagIds[idx];
        for (const [pos, tagId] of tagIds.entries()) {
          childStmts.push(
            local.db
              .prepare("INSERT INTO bag_tags (user_id, bag_id, tag_id, position) VALUES (?, ?, ?, ?)")
              .bind(OWNER_ID, bagId, tagId, pos),
          );
        }
        if (idx % 2 === 0) {
          childStmts.push(
            local.db
              .prepare(
                "INSERT INTO freezes (user_id, bag_id, started_on, ended_on, state_before) VALUES (?, ?, '2025-05-01', '2025-05-15', 'sealed')",
              )
              .bind(OWNER_ID, bagId),
          );
        }
      }
      await local.db.batch(childStmts);
    }

    const trackRowsRead = (raw: D1Database) => {
      let rowsRead = 0;
      const addMeta = (res: { meta?: { rows_read?: number } } | undefined) => {
        rowsRead += Number(res?.meta?.rows_read ?? 0);
      };
      const wrapStmt = (stmt: D1PreparedStatement): D1PreparedStatement =>
        new Proxy(stmt, {
          get(target, prop, receiver) {
            if (prop === "bind") return (...args: unknown[]) => wrapStmt(target.bind(...args));
            if (prop === "all" || prop === "run") {
              return async (...args: unknown[]) => {
                const res = await (target[prop] as (...a: unknown[]) => Promise<{ meta?: { rows_read?: number } }>)(
                  ...args,
                );
                addMeta(res);
                return res;
              };
            }
            if (prop === "__raw") return target;
            return Reflect.get(target, prop, receiver);
          },
        });
      const db = new Proxy(raw, {
        get(target, prop, receiver) {
          if (prop === "prepare") return (sql: string) => wrapStmt(target.prepare(sql));
          if (prop === "batch") {
            return async (stmts: D1PreparedStatement[]) => {
              const unwrapped = stmts.map((s) => (s as unknown as { __raw?: D1PreparedStatement }).__raw ?? s);
              const results = await target.batch(unwrapped);
              for (const r of results) addMeta(r);
              return results;
            };
          }
          return Reflect.get(target, prop, receiver);
        },
      });
      return {
        db,
        get rowsRead() {
          return rowsRead;
        },
        reset() {
          rowsRead = 0;
        },
      };
    };

    const tracker = trackRowsRead(local.db);

    const fullBags = await listBags(tracker.db, OWNER_ID, {}, TODAY);
    const fullArchiveRowsRead = tracker.rowsRead;
    expect(fullBags).toHaveLength(500);

    tracker.reset();
    const historyPage = await loadHistory(tracker.db, OWNER_ID, TODAY, "");
    const historyPageRowsRead = tracker.rowsRead;
    expect(historyPage.bags).toHaveLength(50);
    expect(historyPage.totalCount).toBe(500);
    expect(historyPage.totalPages).toBe(10);

    tracker.reset();
    const apiPage = await listBags(tracker.db, OWNER_ID, { limit: 50, offset: 0 }, TODAY);
    const apiPageRowsRead = tracker.rowsRead;
    expect(apiPage).toHaveLength(50);

    expect(historyPageRowsRead).toBeLessThan(fullArchiveRowsRead * 0.4);
    expect(apiPageRowsRead).toBeLessThan(fullArchiveRowsRead * 0.25);
  }, 30_000);
});
