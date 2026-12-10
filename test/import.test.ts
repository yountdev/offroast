import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildSeed, type NotionExport } from "../scripts/notion-seed";
import { getBag, listBags } from "../src/lib/db/bags";
import { localD1 } from "./helpers/d1";

const TODAY = "2026-12-10";

const fixture = (): NotionExport => ({
  schema: {
    roasters: ["Bean’s Beans", "H&S"],
    origins: ["Kenya", "Burundi"],
    sources: ["Airworks"],
    processing: ["Washed", "Coferment", "Co-ferment"],
    varietals: ["SL-28", "Gesha"],
    tasting_notes: [["Raspberry", "red"], ["Jasmine", "pink"], ["Honey", "brown"]],
  },
  columns: ["id", "name", "state", "roaster", "origin", "source", "amount_g", "roast_date", "frozen_start", "frozen_end", "processing", "varietals", "tasting_notes"],
  pages: [
    ["a".repeat(32), "Mikuba 8", "Open", "H&S", "Burundi", null, 125, "2026-09-06", "2026-11-16", "2026-12-10", ["Washed"], ["SL-28"], ["Raspberry", "Honey"]],
    ["b".repeat(32), "Mulish", "Frozen", "Bean’s Beans", "Kenya", "Airworks", 100, "2026-09-08", "2026-11-16", null, ["Co-ferment"], [], ["Jasmine"]],
    ["c".repeat(32), "Mulish", "Frozen", "Bean’s Beans", "Kenya", "Airworks", 100, "2026-09-08", "2026-11-16", null, ["Co-ferment"], [], ["Jasmine"]],
    ["d".repeat(32), "Gaia Estate", "Open", null, null, null, 100, "2026-08-14", "2026-10-25", null, ["Coferment"], ["Gesha"], []],
    ["e".repeat(32), "Kageyo", "Empty", "H&S", "Kenya", null, 125, "2026-05-08", null, null, [], [], []],
  ],
});

const run = (db: D1Database, sql: string) =>
  db.batch(sql.split(/;\n/).map((s) => s.trim()).filter(Boolean).map((s) => db.prepare(s)));

describe("Notion import", () => {
  let d1: Awaited<ReturnType<typeof localD1>>;
  beforeAll(async () => {
    d1 = await localD1();
  });
  beforeEach(() => d1.reset());
  afterAll(() => d1.dispose());

  it("imports bags, options, tags and freezes", async () => {
    const seed = buildSeed(fixture(), TODAY);
    expect(seed.notes).toEqual(["Gaia Estate is Open with no Frozen End, so its freeze ends on 2026-12-10"]);
    await run(d1.db, seed.sql);

    const bags = await listBags(d1.db, {}, TODAY);
    expect(bags.map((b) => [b.name, b.state, b.days_rested])).toEqual([
      ["Gaia Estate", "open", 72],
      ["Mikuba 8", "open", 71],
      ["Mulish", "frozen", 69],
      ["Mulish", "frozen", 69],
      ["Kageyo", "empty", null],
    ]);

    const mikuba = await getBag(d1.db, 1, TODAY);
    expect(mikuba.roaster?.name).toBe("H&S");
    expect(mikuba.notion_page_id).toBe("a".repeat(32));
    expect(mikuba.tasting_notes.map((t) => [t.name, t.family])).toEqual([["Honey", "brown"], ["Raspberry", "red"]]);
    expect(mikuba.processing.map((t) => t.name)).toEqual(["Washed"]);
    expect(mikuba.freezes).toMatchObject([{ started_on: "2026-11-16", ended_on: "2026-12-10" }]);

    const mulish = await getBag(d1.db, 2, TODAY);
    expect(mulish.processing.map((t) => t.name)).toEqual(["Co-ferment"]);
    expect(mulish.freezes).toMatchObject([{ ended_on: null, state_before: "sealed" }]);

    const { results } = await d1.db.prepare("SELECT count(*) AS n FROM tags WHERE kind = 'processing'").all();
    expect(results[0]).toEqual({ n: 3 });
  });

  it("refuses to run when the database already has data", async () => {
    const { sql } = buildSeed(fixture(), TODAY);
    await run(d1.db, sql);
    await expect(run(d1.db, sql)).rejects.toThrow(/CHECK constraint failed/);
    const { results } = await d1.db.prepare("SELECT count(*) AS n FROM bags").all();
    expect(results[0]).toEqual({ n: 5 });
  });

  it("rejects options that aren't in the schema", () => {
    const data = fixture();
    data.pages[0][3] = "Unknown Roaster";
    expect(() => buildSeed(data, TODAY)).toThrow(/roaster "Unknown Roaster" isn't an option/);
  });
});
