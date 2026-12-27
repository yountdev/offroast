import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { localD1 } from "./helpers/d1";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag, freezeBag, loadCollection, thawBag, updateBagForAction } from "../src/lib/db/bags";
import { getStats, rewindAvailable, updateSettings } from "../src/lib/db/stats";
import { summarizeOpening } from "../src/lib/opening";
import { bagYear, isRewindSeason } from "../src/lib/rewind";
import { ROAST_LEVELS } from "../src/shared/rest-window";
import { bagCreate } from "../src/shared/schemas";
import { loadStats } from "../src/views/Stats";

let d1: Awaited<ReturnType<typeof localD1>>;
const db = () => d1.db;

beforeAll(async () => {
  d1 = await localD1();
}, 30_000);

afterAll(async () => {
  await d1?.dispose();
});

beforeEach(async () => {
  await d1.reset();
});

const add = (input: Record<string, unknown>, today = "2026-12-10") =>
  createBag(db(), OWNER_ID, bagCreate.parse(input), today);

describe("loadStats SQL aggregates", () => {
  it("handles an empty account identically to full collection", async () => {
    const result = await loadStats(db(), OWNER_ID, "2026-12-10");
    expect(result.totalBags).toBe(0);
    expect(result.stateCounts).toEqual({ sealed: 0, open: 0, frozen: 0, empty: 0 });
    expect(result.roastLevelCounts).toEqual({
      ultralight: 0,
      extralight: 0,
      light: 0,
      medium_light: 0,
      medium: 0,
      medium_dark: 0,
      dark: 0,
    });
    expect(result.unleveledCount).toBe(0);
    expect(result.processingBagCount).toBe(0);
    expect(result.opening).toEqual({ rest: null, finish: null });
    expect(result.showRewind).toBe(false);
    expect(result.rewindInNav).toBe(false);
    expect(result.pastYears).toEqual([]);
  });

  it("matches full-collection calculations for mixed states, freezes, processes, and multi-year history", async () => {
    // 1. Finished bag from 2024 with whole-bag freeze before opening and during use, two processes
    const b1 = await add({
      name: "Worka",
      roaster: "Sey",
      origin: "Ethiopia",
      roast_date: "2024-03-01",
      roast_level: "ultralight",
      processing: ["Washed", "Anaerobic"],
      varietals: ["Heirloom"],
      tasting_notes: ["Bergamot", "Peach"],
    });
    await freezeBag(db(), OWNER_ID, b1.id, "2024-03-05");
    await thawBag(db(), OWNER_ID, b1.id, "2024-03-10");
    await updateBagForAction(db(), OWNER_ID, { id: b1.id, state: "open" }, "2024-03-20");
    await freezeBag(db(), OWNER_ID, b1.id, "2024-03-25");
    await thawBag(db(), OWNER_ID, b1.id, "2024-03-28");
    await updateBagForAction(db(), OWNER_ID, { id: b1.id, state: "empty" }, "2024-04-05");

    // 2. Finished bag from 2025 with frozen doses (doses don't pause daysOpen)
    const b2 = await add({
      name: "Pink Bourbon",
      roaster: "Prodigal",
      origin: "Colombia",
      roast_date: "2025-07-01",
      roast_level: "light",
      processing: ["Washed"],
      varietals: ["Pink Bourbon"],
      tasting_notes: ["Cherry"],
    });
    await updateBagForAction(db(), OWNER_ID, { id: b2.id, state: "open" }, "2025-07-15");
    await freezeBag(db(), OWNER_ID, b2.id, "2025-07-18", "doses");
    await updateBagForAction(db(), OWNER_ID, { id: b2.id, state: "empty" }, "2025-07-30");

    // 3. Currently open bag in 2026 without roast_level
    const b3 = await add({
      name: "Gatomboya",
      roaster: "Sey",
      origin: "Kenya",
      roast_date: "2026-05-01",
      processing: ["Natural"],
      varietals: ["SL28"],
      tasting_notes: ["Blackcurrant"],
    });
    await updateBagForAction(db(), OWNER_ID, { id: b3.id, state: "open" }, "2026-05-12");

    // 4. Unopened frozen bag with no roast_date (anchor falls back to created_at in 2023)
    const b4 = await add({
      name: "Mystery Lot",
      roaster: "Onyx",
      roast_level: "medium",
      tasting_notes: ["Chocolate"],
    });
    await db().prepare("UPDATE bags SET created_at = '2023-11-15 10:00:00' WHERE id = ?").bind(b4.id).run();
    await freezeBag(db(), OWNER_ID, b4.id, "2026-05-20");

    // 5. Sealed bag with no processing tags and no roast level
    await add({
      name: "House Blend",
      roast_date: "2026-05-25",
    });

    for (const today of ["2026-06-01", "2026-12-10"]) {
      const actual = await loadStats(db(), OWNER_ID, today);
      const { settings, bags: allBags } = await loadCollection(db(), OWNER_ID, today, "all");
      const { roasters: expectedRoasters } = await getStats(db(), OWNER_ID);
      const expectedOpening = summarizeOpening(allBags);
      const inSeason = isRewindSeason(today);
      const expectedRewindOn = await rewindAvailable(db(), OWNER_ID, settings, today, allBags);
      const currentYear = Number(today.slice(0, 4));
      const expectedPastYears =
        expectedRewindOn && !inSeason
          ? [...new Set(allBags.map(bagYear).filter((y): y is number => y !== null && y < currentYear))].sort(
              (a, b) => b - a,
            )
          : [];

      expect(actual.totalBags).toBe(allBags.length);
      expect(actual.stateCounts).toEqual({
        sealed: allBags.filter((b) => b.state === "sealed").length,
        open: allBags.filter((b) => b.state === "open").length,
        frozen: allBags.filter((b) => b.state === "frozen").length,
        empty: allBags.filter((b) => b.state === "empty").length,
      });
      expect(actual.roastLevelCounts).toEqual(
        Object.fromEntries(ROAST_LEVELS.map((l) => [l, allBags.filter((b) => b.roast_level === l).length])),
      );
      expect(actual.unleveledCount).toBe(allBags.filter((b) => !b.roast_level).length);
      expect(actual.processingBagCount).toBe(allBags.filter((b) => b.processing.length > 0).length);
      expect(actual.processingBagCount).toBe(3); // b1 has 2 processes, still counted once
      expect(actual.opening).toEqual({ rest: expectedOpening.rest, finish: expectedOpening.finish });
      expect(actual.opening.rest).not.toBeNull();
      expect(actual.opening.finish).not.toBeNull();
      expect(actual.stats.origins.map(({ name, bags }) => ({ name, bags }))).toEqual([
        { name: "Colombia", bags: 1 },
        { name: "Ethiopia", bags: 1 },
        { name: "Kenya", bags: 1 },
      ]);
      expect(actual.stats.processes.map(({ name, bags }) => ({ name, bags }))).toEqual([
        { name: "Washed", bags: 2 },
        { name: "Anaerobic", bags: 1 },
        { name: "Natural", bags: 1 },
      ]);
      expect(actual.stats.varieties.map(({ name, bags }) => ({ name, bags }))).toEqual([
        { name: "Heirloom", bags: 1 },
        { name: "Pink Bourbon", bags: 1 },
        { name: "SL28", bags: 1 },
      ]);
      expect(actual.stats.unclassifiedNotes).toEqual([]);
      expect(actual.stats.families.map((f) => [f.family, f.bags, f.notes.map((note) => note.name)])).toEqual([
        ["brown", 1, ["Chocolate"]],
        ["purple", 1, ["Blackcurrant"]],
        ["red", 1, ["Cherry"]],
        ["stone", 1, ["Peach"]],
        ["yellow", 1, ["Bergamot"]],
      ]);
      expect(actual.stats.regions).toEqual([]);
      expect(actual.stats.producers).toEqual([]);
      expect(actual.roasters).toEqual(expectedRoasters);
      expect(actual.showRewind).toBe(expectedRewindOn && inSeason);
      expect(actual.pastYears).toEqual(expectedPastYears);
      if (today === "2026-06-01") {
        expect(actual.pastYears).toEqual([2025, 2024, 2023]);
      } else {
        expect(actual.pastYears).toEqual([]);
      }
    }

    await updateSettings(db(), OWNER_ID, { rewind_enabled: false });
    const disabled = await loadStats(db(), OWNER_ID, "2026-06-01");
    expect(disabled.showRewind).toBe(false);
    expect(disabled.pastYears).toEqual([]);
  });

  it("does not hydrate full bags, varietals, or tasting_notes through queryBags and skips onHand sum", async () => {
    await add({
      name: "Worka",
      roaster: "Sey",
      origin: "Ethiopia",
      roast_date: "2025-10-01",
      processing: ["Washed"],
      varietals: ["Heirloom"],
      tasting_notes: ["Bergamot", "Peach"],
    });

    const queries: string[] = [];
    let batchCalls = 0;
    const tracedDb = new Proxy(db(), {
      get(target, prop, receiver) {
        if (prop === "prepare") {
          return (sql: string) => {
            queries.push(sql);
            return target.prepare(sql);
          };
        }
        if (prop === "batch") {
          return (stmts: D1PreparedStatement[]) => {
            batchCalls += 1;
            return target.batch(stmts);
          };
        }
        return Reflect.get(target, prop, receiver);
      },
    });

    await loadStats(tracedDb, OWNER_ID, "2026-06-01");

    // All stats queries execute in a single D1 batch round trip when price_tracking is off.
    expect(batchCalls).toBe(1);
    // Must not run queryBags' full bag selection, per-bag tag hydration, full freezes scan, or discarded onHand sum.
    expect(queries.some((sql) => /\bproduct_url\b|\bimage_key\b|\bagtron\b/.test(sql))).toBe(false);
    expect(queries.some((sql) => /\bSELECT\s+bt\.bag_id\b/i.test(sql))).toBe(false);
    expect(queries.some((sql) => /\bstate_before\b/.test(sql))).toBe(false);
    expect(queries.some((sql) => /sum\(amount_g\)/i.test(sql))).toBe(false);
    // Varietal and tasting_note queries must only be aggregate GROUP BY queries, never raw per-bag rows.
    for (const sql of queries.filter((q) => /varietal|tasting_note/.test(q))) {
      expect(sql).toMatch(/\bGROUP BY\b/i);
    }
    // Consolidated batch: one bags scan and one tags JOIN bag_tags scan.
    expect(queries.filter((sql) => /\bFROM bags\b/i.test(sql))).toHaveLength(1);
    expect(queries.filter((sql) => /\bJOIN bag_tags\b/i.test(sql))).toHaveLength(1);
  });

  it("counts distinct bags per flavor family, merges spellings, and isolates stats across users", async () => {
    const OTHER_ID = 2;
    await db()
      .prepare(
        "INSERT OR IGNORE INTO users (id, email, webauthn_user_id, created_at, verified_at) VALUES (?, 'other@example.com', X'02', '', '')",
      )
      .bind(OTHER_ID)
      .run();

    // Two notes in the same family on one bag should count as 1 bag for the family.
    await add({
      name: "Stone Fruit Lot",
      roaster: "Sey",
      origin: "Ecuador",
      region: "Loja",
      producer: "Juan Peña",
      processing: ["Washed", "Anaerobic"],
      tasting_notes: ["Peach", "Apricot", "Unclassified Note"],
    });
    await add({
      name: "Second Loja",
      roaster: "Sey",
      origin: "Ecuador",
      region: "loja",
      producer: "juan peña",
      processing: ["Washed"],
      tasting_notes: ["Peach"],
    });
    await createBag(
      db(),
      OTHER_ID,
      bagCreate.parse({
        name: "Other User Bag",
        roaster: "Sey",
        origin: "Ecuador",
        region: "Loja",
        producer: "Juan Peña",
        processing: ["Natural"],
        tasting_notes: ["Peach", "Cherry"],
      }),
      "2026-12-10",
    );

    const page = await loadStats(db(), OWNER_ID, "2026-12-10");

    expect(page.totalBags).toBe(2);
    expect(page.processingBagCount).toBe(2);
    expect(page.stats.regions).toEqual([
      { name: "Loja", origin_id: expect.any(Number), origin: "Ecuador", bags: 2, label: "Loja" },
    ]);
    expect(page.stats.producers).toEqual([{ name: "Juan Peña", bags: 2 }]);
    expect(page.stats.unclassifiedNotes.map((n) => ({ name: n.name, bags: n.bags }))).toEqual([
      { name: "Unclassified Note", bags: 1 },
    ]);
    const yellow = page.stats.families.find((f) => f.notes.some((n) => n.name === "Peach"));
    expect(yellow?.bags).toBe(2);
    expect(yellow?.notes.map((n) => ({ name: n.name, bags: n.bags }))).toEqual([
      { name: "Peach", bags: 2 },
      { name: "Apricot", bags: 1 },
    ]);
  });
});
