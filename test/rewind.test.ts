import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { OWNER_ID } from "../src/lib/auth/users";
import { createBag, listBagAnchorYears, listBags, listBagsByAnchorYear, type Bag } from "../src/lib/db/bags";
import { availableRewindYears, buildRewind, buildRewindReceipt, formatRewindText } from "../src/lib/rewind";
import { hasRewindHistory, isRewindSeason, rewindDaysRemaining, rewindYearFor } from "../src/lib/rewind-dates";
import { updateSettings } from "../src/lib/db/stats";
import { bagCreate } from "../src/shared/schemas";
import { loadRewind, loadRewindPage } from "../src/views/Rewind";
import { localD1 } from "./helpers/d1";

let nextId = 1;
function makeBag(overrides: Partial<Bag> = {}): Bag {
  const id = overrides.id ?? nextId++;
  return {
    id,
    name: `Coffee ${id}`,
    state: "empty",
    caffeine: "regular",
    decaf_method: null,
    low_caf_reason: null,
    product_url: null,
    image_key: null,
    region: null,
    producer: null,
    farm: null,
    roaster: { id: 1, name: "Sey" },
    origin: { id: 1, name: "Ethiopia" },
    amount_g: 250,
    roast_date: "2026-03-10",
    processing: [{ id: 10, name: "Washed", family: null }],
    varietals: [{ id: 20, name: "Heirloom", family: null }],
    tasting_notes: [
      { id: 30, name: "Jasmine", family: "pink" },
      { id: 31, name: "Bergamot", family: "yellow" },
    ],
    freezes: [],
    days_frozen: 0,
    days_rested: null,
    opened_on: null,
    emptied_on: null,
    rest_at_open: null,
    days_open: null,
    roast_level: null,
    agtron: null,
    rest_days: null,
    roaster_rest_days: null,
    rest: null,
    order_id: null,
    item_cents: null,
    created_at: "2026-03-12 10:00:00",
    updated_at: "2026-03-12 10:00:00",
    ...overrides,
  };
}

describe("Off Roast Rewind", () => {
  it("only enables Rewind season in December and early January, defaulting early January to the prior year", () => {
    expect(isRewindSeason("2026-11-30")).toBe(false);
    expect(isRewindSeason("2026-12-01")).toBe(true);
    expect(isRewindSeason("2026-12-11")).toBe(true);
    expect(isRewindSeason("2026-12-31")).toBe(true);
    expect(isRewindSeason("2027-01-01")).toBe(true);
    expect(isRewindSeason("2027-01-15")).toBe(true);
    expect(isRewindSeason("2027-01-16")).toBe(false);
    expect(isRewindSeason("2027-06-15")).toBe(false);

    expect(rewindYearFor("2026-12-11")).toBe(2026);
    expect(rewindYearFor("2027-01-05")).toBe(2026);
  });

  it("handles an empty year gracefully", () => {
    const report = buildRewind([], 2026, 200, 2026);
    expect(report.totalBags).toBe(0);
    expect(report.totalGrams).toBe(0);
    expect(report.estimatedCups).toBe(0);
    expect(report.peakMonth).toBeNull();
    expect(report.availableYears).toEqual([2026]);
    expect(report.persona.title).toBe("Fresh Ledger");
    expect(report.highlights.firstBag).toBeNull();
  });

  it("filters by roast_date year with created_at fallback and lists available years", () => {
    const bags = [
      makeBag({ id: 1, roast_date: "2025-11-20", created_at: "2025-11-25 00:00:00" }),
      makeBag({ id: 2, roast_date: "2026-01-15", created_at: "2026-01-20 00:00:00" }),
      makeBag({ id: 3, roast_date: null, created_at: "2026-02-04 08:30:00" }),
    ];

    expect(availableRewindYears(bags, 2026)).toEqual([2026, 2025]);
    const report = buildRewind(bags, 2026, 200, 2026);
    expect(report.totalBags).toBe(2);
    expect(report.months[0].bags).toBe(1);
    expect(report.months[1].bags).toBe(1);
    expect(report.highlights.firstBag?.id).toBe(2);
    expect(report.highlights.latestBag?.id).toBe(3);
  });

  it("puts Tea in Tea & herbal and treats a family it doesn't know as none", () => {
    const note = (id: number, family: string) =>
      ({ id, name: `Note ${id}`, family }) as unknown as Bag["tasting_notes"][number];
    const report = buildRewind(
      [
        makeBag({
          roast_date: "2026-02-14",
          tasting_notes: [note(1, "blue"), note(2, "green"), note(3, "teal"), note(4, "toString")],
        }),
      ],
      2026,
      200,
      2026,
    );
    expect(report.flavorFamilies).toEqual([{ family: "green", label: "Tea & herbal", bags: 1, share: 100 }]);
    expect(report.topNotes.map((n) => n.family)).toEqual(["green", "green", null, null]);
    expect(report.seasons[0].dominantLabel).toBe("Tea & herbal");
  });

  it.each([
    ["tropical", "The Bright-Cup Chaser"],
    ["sweet", "The Comfort Dialer"],
    ["green", "The Clarity Purist"],
    ["pink", "The Clarity Purist"],
  ] as const)("has a persona for %s", (family, title) => {
    expect(
      buildRewind(
        [makeBag({ roast_date: "2026-02-14", tasting_notes: [{ id: 1, name: "Note", family }] })],
        2026,
        200,
        2026,
      ).persona.title,
    ).toBe(title);
  });

  it("describes a year led by tea or herbs", () => {
    const report = buildRewind(
      [makeBag({ roast_date: "2026-02-14", tasting_notes: [{ id: 1, name: "Black tea", family: "green" }] })],
      2026,
      200,
      2026,
    );
    expect(report.persona.summary).toBe(
      "Tea & herbal notes led 1 bag with washed lots at the top. You went for light, herbal or tea-like cups.",
    );
  });

  it("describes a year led by sugar", () => {
    const report = buildRewind(
      [1, 2].map(() =>
        makeBag({ roast_date: "2026-02-14", tasting_notes: [{ id: 1, name: "Honey", family: "sweet" }] }),
      ),
      2026,
      200,
      2026,
    );
    expect(report.persona.summary).toBe("Sugar notes led 2 bags: syrupy coffees you could drink every day.");
  });

  it("aggregates roasters, origins, flavors, freezes, caffeine, and highlights", () => {
    const bags = [
      makeBag({
        id: 10,
        name: "Benti Nenka",
        state: "empty",
        amount_g: 250,
        roast_date: "2026-01-10",
        roaster: { id: 1, name: "Sey" },
        origin: { id: 1, name: "Ethiopia" },
        tasting_notes: [
          { id: 30, name: "Jasmine", family: "pink" },
          { id: 31, name: "Peach", family: "stone" },
        ],
      }),
      makeBag({
        id: 11,
        name: "Finca La Pradera",
        state: "open",
        amount_g: 340,
        roast_date: "2026-02-14",
        days_rested: 28,
        roaster: { id: 1, name: "Sey" },
        origin: { id: 2, name: "Colombia" },
        processing: [{ id: 11, name: "Natural", family: null }],
        varietals: [{ id: 21, name: "Pink Bourbon", family: null }],
        tasting_notes: [
          { id: 30, name: "Jasmine", family: "pink" },
          { id: 32, name: "Blood Orange", family: "yellow" },
          { id: 33, name: "White Tea", family: "green" },
          { id: 35, name: "Honey", family: "stone" },
          { id: 36, name: "Plum", family: "red" },
        ],
      }),
      makeBag({
        id: 12,
        name: "Nightcap Decaf",
        state: "frozen",
        caffeine: "decaf",
        decaf_method: "EA Sugarcane",
        amount_g: 100,
        roast_date: "2026-02-22",
        days_rested: 12,
        days_frozen: 45,
        freezes: [
          { id: 1, started_on: "2026-03-01", ended_on: "2026-03-20", state_before: "sealed" },
          { id: 2, started_on: "2026-04-01", ended_on: null, state_before: "open" },
        ],
        roaster: { id: 2, name: "April" },
        origin: { id: 2, name: "Colombia" },
        tasting_notes: [{ id: 34, name: "Caramel", family: "brown" }],
      }),
    ];

    const report = buildRewind(bags, 2026, 200, 2026);
    expect(report.totalBags).toBe(3);
    expect(report.totalGrams).toBe(690);
    expect(report.estimatedCups).toBe(46);
    expect(report.peakMonth?.label).toBe("Feb");
    expect(report.peakMonth?.bags).toBe(2);
    expect(report.avgBagsPerActiveMonth).toBe(1.5);
    expect(report.oneOffRoasters).toBe(1);
    expect(report.busiestRoastDay).toBeNull();
    expect(report.peakMonth?.items.map((i) => i.name)).toEqual(["Finca La Pradera", "Nightcap Decaf"]);
    expect(report.seasons.find((s) => s.season === "Winter")).toMatchObject({
      bags: 3,
      dominantFamily: "pink",
      dominantLabel: "Floral",
    });
    expect(report.topRoasters[0]).toMatchObject({ name: "Sey", bags: 2, grams: 590, share: 67 });
    expect(report.topOrigins[0]).toMatchObject({ name: "Colombia", bags: 2 });
    expect(report.flavorFamilies[0]).toMatchObject({ family: "pink", label: "Floral", bags: 2 });
    expect(report.persona.title).toBe("The Clarity Purist");
    expect(report.caffeine).toEqual({ regular: 2, low_caf: 0, decaf: 1, topDecafMethod: "EA Sugarcane" });
    expect(report.frozenBagsCount).toBe(1);
    expect(report.totalFreezeCycles).toBe(2);
    expect(report.totalDaysFrozen).toBe(45);
    expect(report.avgDaysRested).toBe(20);
    expect(report.highlights.heaviestBag?.id).toBe(11);
    expect(report.highlights.smallestBag?.id).toBe(12);
    expect(report.highlights.mostComplexBag?.id).toBe(11);
    expect(report.highlights.longestRestedBag?.id).toBe(11);
    expect(report.highlights.deepestFreezeBag?.id).toBe(12);
    expect(report.restAtOpen).toBeNull();
    expect(report.daysToFinish).toBeNull();
    expect(report.highlights.fastestFinishBag).toBeNull();

    const text = formatRewindText(report);
    expect(text).toContain("Off Roast Rewind 2026: The Clarity Purist");
    expect(text).toContain("Top roaster: Sey (2 bags)");
    expect(text).toContain("Top notes: Jasmine");
  });

  it("reports rest at opening and days to finish when enough bags have dates", () => {
    const dated = (id: number, rest: number, open: number) =>
      makeBag({ id, opened_on: "2026-05-01", emptied_on: "2026-05-20", rest_at_open: rest, days_open: open });
    const report = buildRewind([dated(1, 7, 19), dated(2, 14, 9), dated(3, 21, 30)], 2026, 200, 2026);
    expect(report.restAtOpen).toEqual({ count: 3, average: 14, median: 14 });
    expect(report.daysToFinish).toEqual({ count: 3, average: 19, median: 19 });
    expect(report.highlights.fastestFinishBag).toMatchObject({
      id: 2,
      metric: "9 days",
      detail: "10 days faster than average",
    });

    const sparse = buildRewind([dated(1, 7, 19)], 2026, 200, 2026);
    expect(sparse.restAtOpen).toBeNull();
    expect(sparse.highlights.fastestFinishBag).toBeNull();
  });

  it("counts finished bags for the most patient rest, and leaves today's rest out of past years", () => {
    const bags = [
      makeBag({ id: 1, state: "empty", roast_date: "2025-03-01", opened_on: "2025-04-15", rest_at_open: 45 }),
      makeBag({ id: 2, state: "sealed", roast_date: "2025-11-01", days_rested: 400 }),
      makeBag({ id: 3, state: "sealed", roast_date: "2025-12-01", days_rested: 380 }),
    ];
    const past = buildRewind(bags, 2025, 200, 2026);
    expect(past.highlights.longestRestedBag).toMatchObject({ id: 1, metric: "45 days" });
    expect(past.avgDaysRested).toBeNull();

    const current = buildRewind(bags, 2025, 200, 2025);
    expect(current.highlights.longestRestedBag).toMatchObject({ id: 2, metric: "400 days" });
    expect(current.avgDaysRested).toBe(390);
  });

  it("merges currentYear, deduplicates, and sorts descending when precomputed availableYears are passed", () => {
    const report = buildRewind([makeBag({ id: 1, roast_date: "2025-05-01" })], 2025, 200, 2026, true, [
      2024,
      2025,
      2024,
      Number.NaN,
    ]);
    expect(report.availableYears).toEqual([2026, 2025, 2024]);
    expect(report.totalBags).toBe(1);

    const empty = buildRewind([], 2024, 200, 2026, true, []);
    expect(empty.availableYears).toEqual([2026]);
    expect(empty.totalBags).toBe(0);
    expect(empty.currentYear).toBe(2026);
  });

  it("includes currentYear on RewindReport and formats optional rounded spend in formatRewindText", () => {
    const bags = [makeBag({ id: 1, roast_date: "2025-04-10" }), makeBag({ id: 2, roast_date: "2025-06-15" })];
    const past = buildRewind(bags, 2025, 200, 2026);
    expect(past.year).toBe(2025);
    expect(past.currentYear).toBe(2026);
    expect(buildRewind(bags, 2025, 200).currentYear).toBe(2025);

    expect(formatRewindText(past)).not.toContain("Spent:");
    expect(formatRewindText(past, null)).not.toContain("Spent:");
    expect(formatRewindText(past, 0)).not.toContain("Spent:");

    const withSpend = formatRewindText(past, 306_250);
    const receiptSpend = buildRewindReceipt(past, 306_250).totals.find((t) => t.label === "Spent")?.value;
    expect(receiptSpend).toBe("$3,063");
    expect(withSpend).toContain(`Spent: ${receiptSpend}`);
  });
});

describe("hasRewindHistory and rewindDaysRemaining", () => {
  it("waits until the earliest roast date is more than 30 days ago", () => {
    expect(hasRewindHistory(null, "2026-12-19")).toBe(false);
    expect(hasRewindHistory("2026-11-19", "2026-12-19")).toBe(false);
    expect(hasRewindHistory("2026-11-18", "2026-12-19")).toBe(true);
    expect(hasRewindHistory("2026-12-25", "2026-12-19")).toBe(false);
    expect(hasRewindHistory("2025-06-01", "2026-01-05")).toBe(true);
  });

  it("computes remaining days until unlock across boundary dates", () => {
    expect(rewindDaysRemaining(null, "2026-12-19")).toBeNull();
    expect(rewindDaysRemaining("not-a-date", "2026-12-19")).toBeNull();
    expect(rewindDaysRemaining("2026-12-25", "2026-12-19")).toBe(31);
    expect(rewindDaysRemaining("2026-12-19", "2026-12-19")).toBe(31);
    expect(rewindDaysRemaining("2026-11-30", "2026-12-19")).toBe(12);
    expect(rewindDaysRemaining("2026-11-19", "2026-12-19")).toBe(1);
    expect(rewindDaysRemaining("2026-11-18", "2026-12-19")).toBe(0);
    expect(rewindDaysRemaining("2025-06-01", "2026-01-05")).toBe(0);
  });
});

describe("buildRewindReceipt", () => {
  const isoDay = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);

  it("draws one bar per bag, grouped by month, with wider bars for bigger bags", () => {
    const bags = [
      makeBag({ roast_date: "2026-01-05", amount_g: 100 }),
      makeBag({ roast_date: "2026-01-20", amount_g: 250 }),
      makeBag({ roast_date: "2026-03-02", amount_g: 1000 }),
    ];
    const receipt = buildRewindReceipt(buildRewind(bags, 2026, 200, 2026));
    expect(receipt.barcode?.unit).toBe("bag");
    expect(receipt.barcode?.groups.map((g) => g.bars.length)).toEqual([2, 1]);
    const weights = receipt.barcode!.groups.flatMap((g) => g.bars.map((b) => b.weight));
    expect(weights).toEqual([0.4, 1, 4]);
    expect(receipt.range).toBe("Jan 5 to Mar 2, 2026");
  });

  it("switches to one bar per week when there are too many bags to draw", () => {
    const bags = Array.from({ length: 130 }, (_, i) => makeBag({ roast_date: isoDay(i * 2) }));
    const receipt = buildRewindReceipt(buildRewind(bags, 2026, 200, 2026));
    expect(receipt.barcode?.unit).toBe("week");
    expect(receipt.barcode?.groups[0].bars.length).toBeLessThanOrEqual(53);
    expect(receipt.barcode?.groups[0].bars.reduce((n, b) => n + b.weight, 0)).toBe(130);
  });

  it("leaves out lot lines with no data and keeps a single bag as one bar", () => {
    const bag = makeBag({ roast_date: "2026-05-01", origin: null, processing: [], varietals: [] });
    const receipt = buildRewindReceipt(buildRewind([bag], 2026, 200, 2026));
    expect(receipt.lot.map((l) => l.label)).toEqual(["Roaster"]);
    expect(receipt.range).toBeNull();
    expect(receipt.lead).toBe("Your 2026 so far");
    expect(receipt.items).toEqual([
      { qty: "1", label: "Bag logged" },
      { qty: "1", label: "Bag finished" },
      { qty: "1", label: "Roaster" },
    ]);
    expect(receipt.barcode?.groups.flatMap((g) => g.bars)).toHaveLength(1);
  });

  it("spreads tied tasting notes across families and adds spend only when given", () => {
    const n = (id: number, name: string, family: "pink" | "yellow" | "green") => ({ id, name, family });
    const bags = [
      makeBag({
        tasting_notes: [n(1, "Jasmine", "pink"), n(2, "Rose", "pink"), n(3, "Lemon", "yellow"), n(4, "Mint", "green")],
      }),
      makeBag({
        tasting_notes: [n(1, "Jasmine", "pink"), n(2, "Rose", "pink"), n(3, "Lemon", "yellow"), n(4, "Mint", "green")],
      }),
    ];
    const report = buildRewind(bags, 2026, 200, 2026);
    const receipt = buildRewindReceipt(report);
    expect(new Set(receipt.notes.slice(0, 3).map((note) => note.family)).size).toBe(3);
    expect(receipt.totals.map((l) => l.label)).toEqual(["Total coffee"]);
    expect(buildRewindReceipt(report, 306_200).totals.at(-1)).toEqual({ label: "Spent", value: "$3,062" });
  });
});

function trackRowsRead(db: D1Database) {
  let rowsRead = 0;
  const record = (res: unknown) => {
    const meta = (res as { meta?: { rows_read?: number } } | null)?.meta;
    if (typeof meta?.rows_read === "number") rowsRead += meta.rows_read;
  };
  const wrapStmt = (stmt: D1PreparedStatement): D1PreparedStatement =>
    new Proxy(stmt, {
      get(target, prop, receiver) {
        if (prop === "bind") {
          return (...values: unknown[]) => wrapStmt(target.bind(...values));
        }
        if (prop === "all" || prop === "run") {
          return async () => {
            const res = await (target[prop] as () => Promise<D1Result>)();
            record(res);
            return res;
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  const tracked = new Proxy(db, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (query: string) => wrapStmt(target.prepare(query));
      }
      if (prop === "batch") {
        return async <T = unknown>(statements: D1PreparedStatement[]) => {
          const results = await target.batch<T>(statements);
          for (const res of results) record(res);
          return results;
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return {
    db: tracked,
    get rowsRead() {
      return rowsRead;
    },
    reset() {
      rowsRead = 0;
    },
  };
}

describe("loadRewind (D1)", () => {
  const TODAY = "2026-12-15";
  let d1: Awaited<ReturnType<typeof localD1>>;

  beforeAll(async () => {
    d1 = await localD1({ isolated: true });
  });

  beforeEach(async () => {
    await d1.reset();
  });

  afterAll(() => d1.dispose());

  it("matches full-history buildRewind across multi-year history, null/non-ISO roast_date fallback, Dec 31 created_at, and empty years", async () => {
    const baseBag = {
      state: "empty" as const,
      caffeine: "regular" as const,
      decaf_method: null,
      low_caf_reason: null,
      product_url: null,
      region: null,
      producer: null,
      farm: null,
      amount_g: 250,
      roast_level: null,
      agtron: null,
      rest_days: null,
      processing: ["Washed"],
      varietals: ["Pink Bourbon"],
      tasting_notes: ["Jasmine", "Peach"],
      frozen: false,
      roaster: "Sey",
      origin: "Colombia",
    };

    const b2024 = await createBag(d1.db, OWNER_ID, { ...baseBag, name: "2024 Lot", roast_date: "2024-07-15" }, TODAY);
    await d1.db
      .prepare(
        "INSERT INTO freezes (user_id, bag_id, started_on, ended_on, state_before) VALUES (?, ?, '2024-08-01', '2024-08-20', 'sealed')",
      )
      .bind(OWNER_ID, b2024.id)
      .run();

    await createBag(
      d1.db,
      OWNER_ID,
      { ...baseBag, name: "2025 Normal", roast_date: "2025-03-10", roaster: "April", origin: "Ethiopia" },
      TODAY,
    );

    const b2025Dec31 = await createBag(
      d1.db,
      OWNER_ID,
      { ...baseBag, name: "2025 Null Roast Dec 31", roast_date: null },
      TODAY,
    );
    await d1.db.prepare("UPDATE bags SET created_at = '2025-12-31 23:59:59' WHERE id = ?").bind(b2025Dec31.id).run();

    const b2025NonIso = await createBag(
      d1.db,
      OWNER_ID,
      { ...baseBag, name: "2025 Non-ISO Roast", roast_date: null },
      TODAY,
    );
    await d1.db
      .prepare("UPDATE bags SET roast_date = 'spring-2025', created_at = '2025-08-20 12:00:00' WHERE id = ?")
      .bind(b2025NonIso.id)
      .run();

    const b2025CrossYear = await createBag(
      d1.db,
      OWNER_ID,
      { ...baseBag, name: "2025 Roasted Logged 2026", roast_date: "2025-12-31" },
      TODAY,
    );
    await d1.db
      .prepare("UPDATE bags SET created_at = '2026-01-02 09:00:00' WHERE id = ?")
      .bind(b2025CrossYear.id)
      .run();

    const b2026 = await createBag(
      d1.db,
      OWNER_ID,
      { ...baseBag, name: "2026 Lot", roast_date: "2026-06-01", state: "open" },
      TODAY,
    );
    await d1.db
      .prepare(
        "INSERT INTO freezes (user_id, bag_id, started_on, ended_on, state_before) VALUES (?, ?, '2026-06-10', '2026-06-25', 'open')",
      )
      .bind(OWNER_ID, b2026.id)
      .run();

    const b2026Dec31 = await createBag(
      d1.db,
      OWNER_ID,
      { ...baseBag, name: "2026 Null Roast Dec 31", roast_date: null },
      TODAY,
    );
    await d1.db.prepare("UPDATE bags SET created_at = '2026-12-31 23:59:59' WHERE id = ?").bind(b2026Dec31.id).run();

    const bNullAnchor = await createBag(
      d1.db,
      OWNER_ID,
      { ...baseBag, name: "Unparseable Dates", roast_date: null },
      TODAY,
    );
    await d1.db
      .prepare("UPDATE bags SET roast_date = 'unknown', created_at = 'not-a-date' WHERE id = ?")
      .bind(bNullAnchor.id)
      .run();

    expect(await listBagAnchorYears(d1.db, OWNER_ID)).toEqual([2026, 2025, 2024]);
    expect((await listBagsByAnchorYear(d1.db, OWNER_ID, 2025, TODAY)).map((b) => b.name).sort()).toEqual([
      "2025 Non-ISO Roast",
      "2025 Normal",
      "2025 Null Roast Dec 31",
      "2025 Roasted Logged 2026",
    ]);

    const allBags = await listBags(d1.db, OWNER_ID, {}, TODAY);
    for (const year of [2026, 2025, 2024, 2023]) {
      const actual = (await loadRewind(d1.db, OWNER_ID, TODAY, String(year), 200, false, true)).report;
      const expected = buildRewind(allBags, year, 200, 2026, true);
      expect(actual, `year ${year}`).toEqual(expected);
    }
  });

  it("handles a user with zero bags and still includes currentYear in availableYears", async () => {
    const actual = (await loadRewind(d1.db, OWNER_ID, TODAY, "2026", 200, false, true)).report;
    const expected = buildRewind([], 2026, 200, 2026, true);
    expect(actual).toEqual(expected);
    expect(actual.availableYears).toEqual([2026]);
  });

  it("returns structured eligibility statuses from loadRewindPage", async () => {
    // No bags -> insufficient_history with null roast date
    const empty = await loadRewindPage(d1.db, OWNER_ID, TODAY, null);
    expect(empty.status).toBe("insufficient_history");
    if (empty.status === "insufficient_history") {
      expect(empty.firstRoast).toBeNull();
      expect(empty.daysRemaining).toBeNull();
      expect(empty.rewindInNav).toBe(false);
    }

    // Disabled takes priority even when roast history is missing
    await updateSettings(d1.db, OWNER_ID, { rewind_enabled: false });
    const disabledWithoutHistory = await loadRewindPage(d1.db, OWNER_ID, TODAY, null);
    expect(disabledWithoutHistory.status).toBe("disabled");
    expect(disabledWithoutHistory.rewindInNav).toBe(false);

    // Recent roast date (19 days elapsed vs 2026-12-15) -> insufficient_history with 12 days remaining
    await updateSettings(d1.db, OWNER_ID, { rewind_enabled: true });
    await createBag(
      d1.db,
      OWNER_ID,
      bagCreate.parse({
        name: "Recent Lot",
        roast_date: "2026-11-26",
        amount_g: 250,
        state: "sealed",
      }),
      TODAY,
    );
    const recent = await loadRewindPage(d1.db, OWNER_ID, TODAY, null);
    expect(recent.status).toBe("insufficient_history");
    if (recent.status === "insufficient_history") {
      expect(recent.firstRoast).toBe("2026-11-26");
      expect(recent.daysRemaining).toBe(12);
    }

    // Older roast date (31 days elapsed vs 2026-12-15) -> ready
    await createBag(
      d1.db,
      OWNER_ID,
      bagCreate.parse({
        name: "Older Lot",
        roast_date: "2026-11-14",
        amount_g: 250,
        state: "empty",
      }),
      TODAY,
    );
    const ready = await loadRewindPage(d1.db, OWNER_ID, TODAY, null);
    expect(ready.status).toBe("ready");
    if (ready.status === "ready") {
      expect(ready.report.year).toBe(2026);
      expect(ready.rewindInNav).toBe(true);
    }
  });

  it("reads far fewer D1 rows than full-history listBags across multi-year fixtures with tags and freezes and uses bags_user_anchor_year index", async () => {
    await d1.db.batch([
      d1.db.prepare("INSERT INTO roasters (user_id, name) VALUES (?, 'Sey')").bind(OWNER_ID),
      d1.db.prepare("INSERT INTO origins (user_id, name) VALUES (?, 'Ethiopia')").bind(OWNER_ID),
      d1.db.prepare("INSERT INTO tags (user_id, kind, name) VALUES (?, 'processing', 'Washed')").bind(OWNER_ID),
      d1.db.prepare("INSERT INTO tags (user_id, kind, name) VALUES (?, 'varietal', 'Heirloom')").bind(OWNER_ID),
      d1.db
        .prepare("INSERT INTO tags (user_id, kind, name, family) VALUES (?, 'tasting_note', 'Jasmine', 'pink')")
        .bind(OWNER_ID),
      d1.db
        .prepare("INSERT INTO tags (user_id, kind, name, family) VALUES (?, 'tasting_note', 'Bergamot', 'yellow')")
        .bind(OWNER_ID),
    ]);
    const roasterId = (await d1.db
      .prepare("SELECT id FROM roasters WHERE user_id = ?")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const originId = (await d1.db
      .prepare("SELECT id FROM origins WHERE user_id = ?")
      .bind(OWNER_ID)
      .first<{ id: number }>())!.id;
    const tagIds = (
      await d1.db.prepare("SELECT id FROM tags WHERE user_id = ? ORDER BY id").bind(OWNER_ID).all<{ id: number }>()
    ).results.map((r) => r.id);

    const years = [2022, 2023, 2024, 2025, 2026];
    const bagsPerYear = 20;
    const insertBags: D1PreparedStatement[] = [];
    for (const year of years) {
      for (let i = 0; i < bagsPerYear; i++) {
        const month = String((i % 12) + 1).padStart(2, "0");
        const day = String((i % 25) + 1).padStart(2, "0");
        insertBags.push(
          d1.db
            .prepare(
              "INSERT INTO bags (user_id, name, state, roaster_id, origin_id, amount_g, roast_date) VALUES (?, ?, 'empty', ?, ?, 250, ?)",
            )
            .bind(OWNER_ID, `Coffee ${year}-${i}`, roasterId, originId, `${year}-${month}-${day}`),
        );
      }
    }
    const bagResults = await d1.db.batch(insertBags);

    const childInserts: D1PreparedStatement[] = [];
    bagResults.forEach((res, idx) => {
      const bagId = res.meta.last_row_id;
      const year = years[Math.floor(idx / bagsPerYear)];
      for (const [pos, tagId] of tagIds.entries()) {
        childInserts.push(
          d1.db
            .prepare("INSERT INTO bag_tags (user_id, bag_id, tag_id, position) VALUES (?, ?, ?, ?)")
            .bind(OWNER_ID, bagId, tagId, pos),
        );
      }
      if (idx % 3 === 0) {
        childInserts.push(
          d1.db
            .prepare(
              "INSERT INTO freezes (user_id, bag_id, started_on, ended_on, state_before) VALUES (?, ?, ?, ?, 'sealed')",
            )
            .bind(OWNER_ID, bagId, `${year}-05-01`, `${year}-05-15`),
        );
      }
    });
    await d1.db.batch(childInserts);
    await d1.db.prepare("ANALYZE").run();

    const tracker = trackRowsRead(d1.db);

    const fullBags = await listBags(tracker.db, OWNER_ID, {}, TODAY);
    const fullHistoryRowsRead = tracker.rowsRead;
    const expected = buildRewind(fullBags, 2026, 200, 2026, true);

    tracker.reset();
    const scoped = (await loadRewind(tracker.db, OWNER_ID, TODAY, "2026", 200, false, true)).report;
    const scopedRowsRead = tracker.rowsRead;

    expect(scoped).toEqual(expected);
    expect(fullHistoryRowsRead).toBeGreaterThan(0);
    expect(scopedRowsRead).toBeGreaterThan(0);
    expect(scopedRowsRead).toBeLessThan(fullHistoryRowsRead * 0.3);

    // Capture the exact SQL emitted by listBagsByAnchorYear and listBagAnchorYears and check EXPLAIN QUERY PLAN.
    const captured: { sql: string; params: unknown[] }[] = [];
    const stmtMeta = new WeakMap<object, { sql: string; params: unknown[] }>();
    const tracedDb = new Proxy(d1.db, {
      get(target, prop, receiver) {
        if (prop === "prepare") {
          return (sql: string) => {
            const stmt = target.prepare(sql);
            const wrap = (s: D1PreparedStatement, params: unknown[]): D1PreparedStatement => {
              const proxy = new Proxy(s, {
                get(sTarget, sProp, sReceiver) {
                  if (sProp === "bind") {
                    return (...nextParams: unknown[]) => wrap(sTarget.bind(...nextParams), nextParams);
                  }
                  if (sProp === "all" || sProp === "first" || sProp === "run") {
                    return () => {
                      captured.push({ sql, params });
                      return (sTarget[sProp] as () => Promise<unknown>)();
                    };
                  }
                  const val = Reflect.get(sTarget, sProp, sReceiver);
                  return typeof val === "function" ? val.bind(sTarget) : val;
                },
              });
              stmtMeta.set(proxy as unknown as object, { sql, params });
              return proxy;
            };
            return wrap(stmt, []);
          };
        }
        if (prop === "batch") {
          return async <T = unknown>(stmts: D1PreparedStatement[]) => {
            for (const s of stmts) {
              const info = stmtMeta.get(s as unknown as object);
              if (info) captured.push(info);
            }
            return target.batch<T>(stmts);
          };
        }
        const val = Reflect.get(target, prop, receiver);
        return typeof val === "function" ? val.bind(target) : val;
      },
    });

    await listBagsByAnchorYear(tracedDb, OWNER_ID, 2026, TODAY);
    expect(captured.length).toBeGreaterThanOrEqual(3);
    for (const entry of captured.slice(0, 3)) {
      const plan = await d1.db
        .prepare(`EXPLAIN QUERY PLAN ${entry.sql}`)
        .bind(...entry.params)
        .all<{ detail: string }>();
      const details = plan.results.map((r) => r.detail).join("\n");
      expect(details).toMatch(
        /SEARCH b USING (?:COVERING )?INDEX bags_user_anchor_year \(user_id=\? AND anchor_year=\?\)/,
      );
    }

    captured.length = 0;
    expect(await listBagAnchorYears(tracedDb, OWNER_ID)).toEqual([2026, 2025, 2024, 2023, 2022]);
    expect(captured).toHaveLength(1);
    const yearsPlan = await d1.db
      .prepare(`EXPLAIN QUERY PLAN ${captured[0].sql}`)
      .bind(...captured[0].params)
      .all<{ detail: string }>();
    const yearsDetails = yearsPlan.results.map((r) => r.detail).join("\n");
    expect(yearsDetails).toMatch(
      /SEARCH bags USING (?:COVERING )?INDEX bags_user_anchor_year \(user_id=\? AND anchor_year>\?\)/,
    );
    expect(yearsDetails).toMatch(
      /SEARCH bags USING (?:COVERING )?INDEX bags_user_anchor_year \(user_id=\? AND anchor_year>\? AND anchor_year<\?\)/,
    );
    expect(yearsDetails).not.toContain("USE TEMP B-TREE FOR DISTINCT");
  });
});
